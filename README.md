# Node Web Session

**Node Web Session provides a lightweight, framework-agnostic browser environment that runs exclusively in Node.js.** The `node-web-session` package exports `NodeRuntime`.

A Node process can interact with a mounted app and serialize its current state as HTML without launching a browser. NodeRuntime supplies the DOM, browser globals, navigation state, and in-memory Web Storage. An isolated session gives each request its own document and state. A global browser installation preserves them across consecutive mounts in a script.

Node Web Session provides browser-like APIs rather than a browser engine. It does not compute layout. The [Location and History APIs](#location-and-history) simulate navigation in memory without fetching pages or running their scripts.

[Usage](#usage) · [App examples](#app-examples) · [API](#api) · [SSR comparison](#ssr-comparison) · [Develop](#develop) · [License and origin](#license-and-origin)

## Usage

The compiled package declares Node.js `>=22.0.0`. The support policy covers only branches in Active LTS or Maintenance LTS, starting with the oldest branch still in LTS that meets the declared minimum. Check the [official Node.js release schedule](https://nodejs.org/en/about/previous-releases#release-schedule) when choosing a version.

```sh
npm install node-web-session
```

```js
import { NodeRuntime } from "node-web-session";

const html = NodeRuntime.run(() => {
  const heading = document.createElement("h1");
  heading.textContent = location.pathname;
  document.body.append(heading);
  return heading.outerHTML;
}, { url: "https://example.com/catalog" });

console.log(html); // <h1>/catalog</h1>
```

The two rendering examples below share `app.mjs`. Its `mount()` reads the current route and stores a render count in Web Storage.

```js
// app.mjs
export function mount() {
  const count = Number(localStorage.getItem("render-count") ?? "0") + 1;
  localStorage.setItem("render-count", String(count));

  const main = document.createElement("main");
  main.setAttribute("data-render-count", String(count));
  main.textContent = location.pathname;
  document.body.textContent = "";
  document.body.append(main);
}
```

Both launchers import this app statically. Static imports evaluate before the launcher activates the browser environment, so the app reads browser globals inside `mount()`. Importing NodeRuntime alone leaves the host globals unchanged.

### Rendering in Node.js

A script or sequential preview can keep state between mounts through `NodeRuntime.installBrowser()`. The second mount below sees the new route and the first mount's storage write:

```js
// shared.mjs
import { NodeRuntime } from "node-web-session";
import { mount } from "./app.mjs";

NodeRuntime.installBrowser({ url: "https://example.test/account" });
mount();
console.log(document.body.outerHTML);
// <body><main data-render-count="1">/account</main></body>

history.pushState(null, "", "/settings");
mount();
console.log(document.body.outerHTML);
// <body><main data-render-count="2">/settings</main></body>
```

With `node shared.mjs`, both mounts use the shared document, history, listeners, and storage. DOM edits remain visible until the app replaces them. Independent requests get separate NodeRuntime state through `run()`.

### Request-scoped rendering

`NodeRuntime.run()` opens a fresh session at the request's absolute URL. The callback mounts the app and prepends the HTML doctype to `document.documentElement.outerHTML`. An HTTP handler can send the returned string as `text/html`.

```js
// session.mjs
import { NodeRuntime } from "node-web-session";
import { mount } from "./app.mjs";

function renderPage(url) {
  return NodeRuntime.run(
    () => {
      mount();
      return `<!doctype html>${document.documentElement.outerHTML}`;
    },
    { url }
  );
}

console.log(renderPage("https://example.test/account"));
// <!doctype html><html><head></head><body><main data-render-count="1">/account</main></body></html>
console.log(renderPage("https://example.test/settings"));
// <!doctype html><html><head></head><body><main data-render-count="1">/settings</main></body></html>
```

With `node session.mjs`, each render starts at `1` because each call creates a fresh document, history, listeners, and two empty in-memory stores. The same separation holds when calls overlap and resume after `await`. With an async `mount()`, the callback awaits it before serialization.

A session works without a shared browser. Outside a session, reads see the shared browser if installed, or the host's original globals otherwise. Sessions isolate NodeRuntime state. Module-level singletons remain shared, and a session provides no sandbox for untrusted JavaScript.

### HTML parsing and serialization

`new Document()` creates an editable tree. Parsing with `htmlToDom()` and serializing an element through `outerHTML` require neither browser globals nor a session.

**`htmlToDom()`, `innerHTML`, and `Element.setHTML()` require trusted or previously sanitized markup.** None sanitizes HTML. NodeRuntime's `setHTML()` delegates to `innerHTML` and does not provide the browser method's sanitization guarantees. `textContent` and `createTextNode()` handle plain text.

```js
import { Document, htmlToDom } from "node-web-session";

const doc = new Document();
const fragment = htmlToDom('<h1 id="title">Draft</h1><p>Server preview</p>');
doc.body.appendChild(fragment);
doc.getElementById("title").textContent = "Account & settings";

console.log(doc.body.innerHTML);
// <h1 id="title">Account &amp; settings</h1><p>Server preview</p>
console.log(doc.body.outerHTML);
// <body><h1 id="title">Account &amp; settings</h1><p>Server preview</p></body>
```

`htmlToDom()` returns a fragment for the two roots above. Once the fragment is in a container, `innerHTML` returns only the child markup, while `outerHTML` includes the container tag. [HTML conversion](#html-conversion) covers return types and full-page rendering.

### Testing app iterations

This app shows its current theme and saves the button's choice to `localStorage`. It starts in light mode unless the saved preference is `dark`.

**`theme-app.mjs`**

```js
export function mount() {
  // Each mount reads the saved preference. Light is the default.
  let theme = localStorage.getItem("theme") === "dark" ? "dark" : "light";
  const view = document.createElement("main");
  const mode = document.createElement("output");
  mode.setAttribute("aria-label", "Current theme");
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Toggle theme";

  function showTheme() {
    view.className = theme;
    mode.textContent = theme;
  }

  function toggleTheme() {
    // A click saves the new preference and updates the current view.
    theme = theme === "light" ? "dark" : "light";
    localStorage.setItem("theme", theme);
    showTheme();
  }

  button.addEventListener("click", toggleTheme);
  showTheme();
  view.append(mode, " ", button);
  document.body.append(view);

  // Unmounting removes the listener and view without clearing the preference.
  return function unmount() {
    button.removeEventListener("click", toggleTheme);
    view.remove();
  };
}
```

The `node:test` case starts with empty storage in a single `NodeRuntime.run()` session. The app registers its cleanup for `unload`, which runs on the outgoing page during `location.reload()`. The test then mounts the app explicitly in the new document and checks that it reads the saved theme from the same session's `localStorage`.

**`theme.test.mjs`**

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { NodeRuntime } from "node-web-session";
import { mount } from "./theme-app.mjs";

test("restores the saved theme after a local reload", () => {
  // All mounts share this session's localStorage, which starts empty.
  NodeRuntime.run(() => {
    function assertTheme(expected) {
      const view = document.querySelector("main");
      assert.equal(view.className, expected);
      assert.equal(view.querySelector("output").textContent, expected);
    }

    // The first mount shows the light theme because no preference is saved yet.
    const outgoing = document;
    window.addEventListener("unload", mount(), { once: true });
    assertTheme("light");

    // The click changes the displayed theme and saves the new value.
    document.querySelector("main button").click();
    assertTheme("dark");
    assert.equal(localStorage.getItem("theme"), "dark");

    // Unload removes the old view. Reload leaves the new document ready to mount.
    location.reload();
    assert.equal(outgoing.querySelector("main"), null);
    assert.notEqual(document, outgoing);
    assert.equal(document.querySelector("main"), null);
    window.addEventListener("unload", mount(), { once: true });
    assertTheme("dark");

    // A direct storage change checks that the next view reads the latest preference.
    localStorage.setItem("theme", "light");
    location.reload();
    mount();
    assertTheme("light");
  });
});
```

With both files in the same directory of the app project, Node.js runs the case directly, with no app build, HTML file, or web server:

```sh
node --test theme.test.mjs
```

## App examples

Inferno, Preact, React, Svelte, and Vue each have their own directory under `examples/`. Each directory holds the browser app, its dependencies, a build that writes a client ES module to its own `dist/`, and one `node:test` example. NodeRuntime loads only on the Node.js side. The test mounts the client bundle and checks that a click changes the same `<output>` from `0` to `1`, without an HTML file or web server.

These counters look up `#app`, so their tests provide that element. An app that already mounts into `document.body` uses the session's existing body, as in [request-scoped rendering](#request-scoped-rendering).

The source checkout includes runnable projects under `examples/`. The npm package includes the listings below in this README, but does not ship those project directories. To run a checkout example, first [install dependencies and build Node Web Session](#develop), then run these commands in `examples/inferno`, `examples/preact`, `examples/react`, `examples/svelte`, or `examples/vue`.

```sh
npm install --install-links --ignore-scripts --workspaces=false --no-audit --no-fund
node build.mjs
node --test counter.test.mjs
```

Each example declares `node-web-session` as `file:../..`. With `--install-links`, npm installs a copy of the built package into the example project. Build the runtime before installing the example so that copy includes the compiled entry.

### Inferno

Inferno's class component holds the count in state. The test imports the client bundle statically because the app reads `document` only when `mount()` runs.

**`examples/inferno/inferno.jsx`**

```jsx
/** @jsx createElement */
import { Component, render } from "inferno";
import { createElement } from "inferno-create-element";

class Counter extends Component {
  state = { count: 0 };

  render() {
    return (
      <div>
        <button type="button" onClick={() => this.setState(({ count }) => ({ count: count + 1 }))}>
          Increment count
        </button>{" "}
        <output aria-label="Count">{this.state.count}</output>
      </div>
    );
  }
}

export function mount() {
  render(<Counter />, document.getElementById("app"));
}
```

**`examples/inferno/counter.test.mjs`**

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { NodeRuntime } from "node-web-session";
import { mount } from "./dist/inferno.mjs";

test("Inferno updates the counter in Node.js", async () => {
  await NodeRuntime.run(async () => {
    const root = document.createElement("div");
    root.id = "app";
    document.body.append(root);
    mount();

    const button = root.querySelector("button");
    const count = root.querySelector("output");
    assert.ok(button && count);
    assert.equal(count.textContent.trim(), "0");

    button.click();
    await setImmediate();
    assert.equal(count.textContent.trim(), "1");
  });
});
```

### Preact

Preact stores the count in `useState`. The test also imports the client bundle statically. The app looks up `#app` in the active document inside `mount()`.

**`examples/preact/preact.jsx`**

```jsx
/** @jsxRuntime automatic */
/** @jsxImportSource preact */
import { render } from "preact";
import { useState } from "preact/hooks";

function Counter() {
  const [count, setCount] = useState(0);

  return (
    <div>
      <button type="button" onClick={() => setCount((current) => current + 1)}>
        Increment count
      </button>{" "}
      <output aria-label="Count">{count}</output>
    </div>
  );
}

export function mount() {
  render(<Counter />, document.getElementById("app"));
}
```

**`examples/preact/counter.test.mjs`**

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { NodeRuntime } from "node-web-session";
import { mount } from "./dist/preact.mjs";

test("Preact updates the counter in Node.js", async () => {
  await NodeRuntime.run(async () => {
    const root = document.createElement("div");
    root.id = "app";
    document.body.append(root);
    mount();

    const button = root.querySelector("button");
    const count = root.querySelector("output");
    assert.ok(button && count);
    assert.equal(count.textContent.trim(), "0");

    button.click();
    await setImmediate();
    assert.equal(count.textContent.trim(), "1");
  });
});
```

### React

React stores the count in `useState` and mounts with `createRoot()`. The test imports the client bundle inside `NodeRuntime.run()` and waits for the expected output before and after the click.

**`examples/react/react.jsx`**

```jsx
/** @jsxRuntime automatic */
import { useState } from "react";
import { createRoot } from "react-dom/client";

function Counter() {
  const [count, setCount] = useState(0);

  return (
    <div>
      <button type="button" onClick={() => setCount((current) => current + 1)}>
        Increment count
      </button>{" "}
      <output aria-label="Count">{count}</output>
    </div>
  );
}

export function mount() {
  createRoot(document.getElementById("app")).render(<Counter />);
}
```

**`examples/react/counter.test.mjs`**

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { NodeRuntime } from "node-web-session";

test("React updates the counter in Node.js", async () => {
  await NodeRuntime.run(async () => {
    const root = document.createElement("div");
    root.id = "app";
    document.body.append(root);
    const { mount } = await import("./dist/react.mjs");
    await mount();

    const mountDeadline = performance.now() + 2000;
    while (root.childNodes.length === 0 && performance.now() < mountDeadline) {
      await setTimeout(10);
    }

    const button = root.querySelector("button");
    const count = root.querySelector("output");
    assert.ok(button && count, "Expected a button and counter output");
    assert.equal(count.textContent.trim(), "0");

    button.click();
    const updateDeadline = performance.now() + 2000;
    while (count.textContent.trim() !== "1" && performance.now() < updateDeadline) {
      await setTimeout(10);
    }
    assert.equal(count.textContent.trim(), "1");
  });
});
```

### Svelte

The Svelte client bundle needs browser globals during initial module evaluation. The test imports it inside `NodeRuntime.run()`, where the [session's browser globals](#browser-globals) are available. Node still caches the imported module.

**`examples/svelte/Counter.svelte`**

```svelte
<script>
  let count = $state(0);
</script>

<div>
  <button type="button" onclick={() => count++}>Increment count</button>
  <output aria-label="Count">{count}</output>
</div>
```

**`examples/svelte/svelte.js`**

```js
import { mount as mountComponent } from "svelte";
import Counter from "./Counter.svelte";

export function mount() {
  mountComponent(Counter, { target: document.getElementById("app") });
}
```

**`examples/svelte/counter.test.mjs`**

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { NodeRuntime } from "node-web-session";

test("Svelte updates the counter in Node.js", async () => {
  await NodeRuntime.run(async () => {
    // The Svelte client bundle reads browser globals when it is first imported.
    const { mount } = await import("./dist/svelte.mjs");
    const root = document.createElement("div");
    root.id = "app";
    document.body.append(root);
    mount();

    const button = root.querySelector("button");
    const count = root.querySelector("output");
    assert.ok(button && count);
    assert.equal(count.textContent.trim(), "0");

    button.click();
    await setImmediate();
    assert.equal(count.textContent.trim(), "1");
  });
});
```

### Vue

The checkout's `examples/vue/build.mjs` compiles `Counter.vue` and bundles it for the browser. The test imports the client bundle inside `NodeRuntime.run()` and calls `mount()` to render the counter into `#app`.

**`examples/vue/Counter.vue`**

```vue
<script setup>
import { ref } from "vue";

const count = ref(0);
</script>

<template>
  <div>
    <button type="button" @click="count++">Increment count</button>
    <output aria-label="Count">{{ count }}</output>
  </div>
</template>
```

**`examples/vue/vue.js`**

```js
import { createApp } from "vue";
import Counter from "./Counter.vue";

export function mount() {
  createApp(Counter).mount("#app");
}
```

**`examples/vue/counter.test.mjs`**

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { NodeRuntime } from "node-web-session";

test("Vue updates the counter in Node.js", async () => {
  await NodeRuntime.run(async () => {
    const root = document.createElement("div");
    root.id = "app";
    document.body.append(root);
    const { mount } = await import("./dist/vue.mjs");
    await mount();

    const button = root.querySelector("button");
    const count = root.querySelector("output");
    assert.ok(button && count);
    assert.equal(count.textContent.trim(), "0");

    button.click();
    await setImmediate();
    assert.equal(count.textContent.trim(), "1");
  });
});
```

## API

### Package exports

The [package entry](src/index.ts) exports every constructor that NodeRuntime exposes as a [browser global](#browser-globals). Importing the package leaves the process globals unchanged. Values such as `window`, `document`, and `localStorage` come from the active environment and are available as globals rather than named imports.

| Area                    | Exports                                                                                                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime and environment | `NodeRuntime`, `Window`, `Location`, `History`                                                                                                                               |
| Storage                 | `ServerStorage`, `Storage` (the same class)                                                                                                                                  |
| DOM                     | `Node`, `Element`, `Document`, `DocumentFragment`, `DocumentType`, `HTMLFormElement`, `HTMLIFrameElement`, `HTMLTemplateElement`, `SVGElement`, `Attr`, `CharacterData`, `Text`, `Comment` |
| Markup                  | `htmlToDom`, `domToHtml`                                                                                                                                                     |
| Events                  | `EventTarget`, `Event`, `FocusEvent`, `KeyboardEvent`, `MouseEvent`, `SubmitEvent`, `PopStateEvent`                                                                          |
| Observation             | `MutationObserver`, `MutationRecord` (TypeScript type only)                                                                                                                  |

#### Module entry points

| Entry             | Import and resolution                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node ESM          | `import { NodeRuntime } from "node-web-session"`. The TypeScript settings are `module: "ESNext"` and `moduleResolution: "Bundler"`. |
| Node CommonJS     | `const { NodeRuntime, Window } = require("node-web-session")`. The CommonJS types also resolve with TypeScript `NodeNext`. |
| Node UMD          | `require("node-web-session/dist/index.min.js")` from Node.js. An AMD loader on Node.js must resolve `node:async_hooks` and `toolroom`. |
| TypeScript source | `import { NodeRuntime } from "node-web-session/source"` with Bun or another tool that transpiles TypeScript dependencies and resolves extensionless imports. |

Use one entry consistently so the app and its integrations share a runtime instance. The UMD entry runs in Node.js and is not a browser script. The [package manifest](package.json) defines the entry map and Node.js requirement.

### Runtime and storage

| Entry                                                                         | Behavior                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NodeRuntime.installBrowser({ url }: { url: string \| URL })`                 | Sets and returns the shared browser. The URL also configures where future `run()` calls start, independent of navigation in the shared browser. Calling it again replaces the shared browser.                                                                                                                                                                            |
| `NodeRuntime.run<T>(callback: () => T, options?: { url?: string \| URL }): T` | Runs the callback in a fresh browser session. An explicit `url` must be absolute and sets the starting URL for this session only. The default is the URL configured when the shared browser was installed, or `https://runtime.invalid/` if none was installed. Returns the callback result as-is and propagates errors. An invalid URL throws before the callback runs. |
| `NodeRuntime.resetHistory(): void`                                            | Restores the current session's initial URL, one history entry, and a null state. Keeps listeners and emits no `popstate`. Throws outside a session.                                                                                                                                                                                                                      |
| `new ServerStorage()`                                                         | Creates a memory-backed store. `getItem(key)`, `setItem(key, value)`, `removeItem(key)`, `key(index)`, `length`, and `clear()` use the active session or that instance's fallback store outside a session. `store` exposes the current backing record. `toJSON()` returns a shallow copy.                                                                                |
| `ServerStorage.isContextActive()` / `storage.isContextActive()`               | Returns whether an async session is active. A shared browser by itself is not a session.                                                                                                                                                                                                                                                                                 |

`localStorage` and `sessionStorage` are separate in-memory stores, available as globals and as properties of `window`. Sessions start with empty stores and their writes do not reach other sessions, the shared browser, or the host's storage. The [runtime](src/runtime.ts) and [storage](src/server-storage.ts) sources define their signatures.

### Browser globals

Both activation modes expose these names on the Node global object. Except for `browser`, an alias of `window`, each name also resolves to the same object or constructor on `window`.

| Group                           | Names                                                                                                                                                                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active environment              | `browser`, `window`, `document`, `location`, `history`, `localStorage`, `sessionStorage`                                                                                     |
| Environment constructors        | `Window`, `Location`, `History`, `Storage`                                                                                                                                   |
| DOM constructors                | `Node`, `Element`, `Document`, `DocumentFragment`, `DocumentType`, `HTMLFormElement`, `HTMLIFrameElement`, `HTMLTemplateElement`, `SVGElement`, `Attr`, `CharacterData`, `Text`, `Comment` |
| Event and observer constructors | `EventTarget`, `Event`, `FocusEvent`, `KeyboardEvent`, `MouseEvent`, `SubmitEvent`, `PopStateEvent`, `MutationObserver`                                                      |

`Storage` aliases `ServerStorage` and `Attr` is the runtime's attribute class. `window` and its DOM nodes are runtime `EventTarget` instances. Runtime DOM targets take runtime events, and native targets take host events. NodeRuntime does not install `HTMLElement`.

An active session takes precedence over the shared browser. Without either, reads fall back to the original host values. Activation rejects non-configurable globals on the list before installing any accessors.

Constructors imported from the same package entry are identical to the corresponding constructors on the active `window`. The imported `Window` therefore recognizes the session's `window` instance:

```js
import { NodeRuntime, Window } from "node-web-session";

NodeRuntime.run(() => {
  console.log(window instanceof Window); // true
});
```

### Global fetch

`fetch()` and `window.fetch()` use the same function. It resolves relative URL strings against the active environment's current `location.href` on each call. A `run()` session takes precedence over the shared browser from `installBrowser()`. Navigation can change the base for the next request without making a request itself.

Absolute URL strings, `URL` and `Request` objects, and request options pass through unchanged to the host fetch. With neither environment active, the global `fetch()` uses the host fetch without URL resolution.

### Location and history

| Entry                                                                                 | Behavior                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `location`                                                                            | Exposes `href`, `origin`, `hostname`, `protocol`, `port`, `pathname`, `search`, and `hash`. The active document shares the environment's `location`. `location.setUrl(URL)` only updates the URL. It keeps the document and history and emits no navigation events.                                  |
| `location.href = url`, `location.assign(url)`, `location.replace(url)`                | Resolve the destination against the current URL. Assignment and `assign()` add a history entry and discard forward entries. `replace()` replaces the current entry. Invalid URLs throw before the transition. Navigation to a different origin is outside the simulation and throws `SecurityError`. |
| `location.reload()`                                                                   | Replaces the document locally. Preserves the URL, current history entry and its state, forward entries, and both storage areas.                                                                                                                                                                      |
| `history.state`, `history.length`                                                     | Expose the current entry's state and the number of entries.                                                                                                                                                                                                                                          |
| `history.pushState(state, unused, url?)`, `history.replaceState(state, unused, url?)` | These methods add or replace an entry and update the URL without making a network request. Relative URLs resolve against the current URL. A cross-origin URL throws `SecurityError`. Neither method emits `popstate`.                                                                                |
| `history.back()`, `history.forward()`, `history.go(delta?)`                           | Traversal within the same document keeps the mounted page and emits `popstate` with the destination entry's state. Traversal to another page creates a fresh document instead of restoring a cached DOM. An out-of-range or zero delta does nothing.                                                 |
| `history.reset()`                                                                     | Restores that history object's starting URL and one entry with null state, without emitting `popstate`. `NodeRuntime.resetHistory()` resets the active session's history.                                                                                                                            |

A fragment-only change through `location.href`, `assign()`, or `replace()` keeps the mounted page and emits `hashchange` on `window` with `oldURL` and `newURL`. The History state methods still update the current document without emitting `hashchange` or `unload`.

When navigation replaces a document, NodeRuntime dispatches `unload` synchronously on `window` while the old document, URL, and history entry are still active. Calls that navigate, modify history, or change the URL with `location.setUrl()` are ignored during this teardown. The window then drops the page's listeners and exposes a new document with `html`, `head`, and `body`. On cross-document history traversal, NodeRuntime dispatches `popstate` after this replacement, so the outgoing app does not receive it. The script or test can mount explicitly as soon as the call returns, after that dispatch. NodeRuntime makes no navigation requests, loads no destination markup, and runs no destination scripts.

### HTML conversion

| Entry                                                             | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `htmlToDom(html: string): Element \| Text \| DocumentFragment`    | Parses trusted or previously sanitized markup with a lightweight, non-contextual parser. A single parsed root can be an element or text node. Multiple roots return a fragment. A string without tags, including `""`, returns a fragment with a text node.                                                                                                                                                                                          |
| `domToHtml(node: Node, rawText?: boolean): string`                | Serializes documents, doctypes, elements, text and representable comments. Escapes ordinary text and attribute values, and preserves raw text inside HTML `script` and `style` elements. The optional `rawText` flag skips escaping when serializing a text node directly. A `DocumentFragment` serializes as `""`. Once the fragment is in an element, use `innerHTML` for child markup or `outerHTML` to include the element itself. |
| `element.innerHTML`, `element.setHTML(html)`, `element.outerHTML` | `innerHTML` returns the child markup and `outerHTML` includes the element itself. Assigning `innerHTML` replaces the element's children. `setHTML()` delegates to `innerHTML`. Both mutation paths require trusted or previously sanitized markup.                                                                                                                                                                                                   |

Neither conversion helper requires an active session. `doc.implementation.createHTMLDocument(title?)` creates a document with a doctype. For a document without one, the serialized page can start with a separate `<!doctype html>` prefix. Element `textContent` omits comments. Serialization rejects comment data that HTML cannot represent as a comment.

### DOM reference

Document factories and DOM mutation methods keep node ownership, event targets, and mutation records consistent. The [DOM source](src/dom.ts) defines the classes and member signatures.

| Surface                      | Methods and properties                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Document`                   | `new Document()` creates `html`, `head`, and `body` without a doctype or browser globals. Properties include `documentElement`, `head`, `body`, `doctype`, `defaultView`, `location`, and `activeElement`. The node factories are `createElement()`, `createElementNS()`, `createTextNode()`, `createComment()`, and `createDocumentFragment()`. `implementation.createHTMLDocument(title?)` creates a separate document with a doctype and optional title.                                                                      |
| `Node` tree operations       | `appendChild()`, `insertBefore()`, `replaceChild()`, `removeChild()`, `remove()`, `before()`, `replaceWith()`, and `cloneNode(deep?)`. `Element.append()` accepts nodes and plain strings, as do `before()` and `replaceWith()`. Inserting a fragment moves its children. `Element.moveBefore(node, reference)` moves an existing node within the same tree. A `null` reference moves it to the end.                                                                                                                             |
| Tree access                  | `ownerDocument`, `isConnected`, `parentNode`, `parentElement`, `childNodes`, `firstChild`, `lastChild`, `previousSibling`, and `nextSibling`. `firstElementChild`, `nextElementSibling`, and the live `children` collection skip text and comments. `children` supports indexing, `length`, `item()` and iteration. DOM mutation methods keep node arrays and parent links in sync.                                                                                                                                              |
| Queries                      | `document.getElementById()`, plus `querySelector()` and `querySelectorAll()` on a document, element, or fragment. Supports tags, IDs, classes, attribute presence or double-quoted equality, and descendant combinations. Unsupported syntax throws `SyntaxError`.                                                                                                                                                                                                                                                               |
| Node metadata and text       | `nodeName`, `tagName`, `nodeType`, `baseURI`, `nodeValue`, and `textContent`. Elements also expose `localName`, `namespaceURI`, `id`, `dataset`, and `innerText`. Assigning `textContent` replaces an element's children with plain text. `Text` and `Comment` expose `data` through `CharacterData`. `DocumentType.name` is `html` for the runtime's HTML doctype.                                                                                                                                                              |
| Attributes                   | `attributes`, `getAttribute()`, `hasAttribute()`, `setAttribute()`, `removeAttribute()`, and their `NS` variants. Attribute objects expose `name`, `nodeName`, `namespaceURI`, `prefix`, `localName`, `ownerElement`, `value`, and `nodeValue`.                                                                                                                                                                                                                                                                                  |
| Classes and inline styles    | `className` and `classList` stay in sync. `classList` provides `value`, `length`, indexed access, `item()`, `contains()`, `add()`, `remove()`, `replace()`, `toggle()`, `toString()`, `entries()`, `keys()`, `values()`, `forEach()`, and iteration. `supports()` throws because the class attribute has no fixed list of tokens. `style` supports `cssText`, direct property assignment, `getPropertyValue()`, `getPropertyPriority()`, `setProperty()`, and `removeProperty()`. It does not compute styles or apply a cascade. |
| Templates                    | `document.createElement("template")` exposes `content`, a detached `DocumentFragment`. Assigning the template's `innerHTML` replaces the contents of that fragment. Document queries skip the fragment until its nodes are inserted. Deep clones and serialization include its contents.                                                                                                                                                                                                                                         |
| Forms and controls           | `HTMLFormElement.elements` is a snapshot. `reset()` restores defaults if the reset event is not canceled. `requestSubmit(submitter?)` dispatches a submit event without native validation or network submission. Supported controls expose `form`, `type`, `name`, `disabled`, and separate current and default state through `value` / `defaultValue`, `checked` / `defaultChecked`, and `selected` / `defaultSelected`. Select elements expose `multiple`, `options`, `selectedOptions`, and `selectedIndex`.                  |
| Focus, selection, and frames | `focus()`, `blur()`, and `document.activeElement` track focus. Supported inputs and textareas expose `selectionStart`, `selectionEnd`, `selectionDirection`, `setSelectionRange()`, and `select()`. An attached `HTMLIFrameElement` exposes `contentDocument` and `contentWindow` for local focus traversal. It does not load URLs.                                                                                                                                                                                              |

#### Node imports across documents

`destination.importNode(source, true)` creates a detached copy owned by `destination`. `appendChild()` or `insertBefore()` inserts the copy as a separate operation. `source.cloneNode(true)` creates a copy with the original owner document. Neither method moves the source or copies listeners registered with `addEventListener()`.

When `deep` is omitted or `false`, the copy includes the node and its attributes without descendants. A deep import also copies template content into a fragment owned by the destination document. `importNode()` expects nodes from the same NodeRuntime package instance. It rejects a `Document` with `NotSupportedError` and non-node values with `TypeError`.

### Events and mutation observation

| Entry                            | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EventTarget`                    | `addEventListener(type, listener, options?)`, `removeEventListener(type, listener, options?)` and `dispatchEvent(event)`. Supports function listeners and objects with `handleEvent()`, capture/target/bubble phases, and `once`, `passive`, and `signal` options. Functional handler properties such as `onclick` register handlers. Inline JavaScript event attributes are not evaluated. Listener exceptions propagate to the Node caller.                       |
| `Event(type, options?)`          | Base synthetic event with `type`, `target` (also `srcElement`), `currentTarget`, `eventPhase`, `timeStamp`, `isTrusted`, `bubbles`, `cancelable`, `composed`, `defaultPrevented`, and `propagationStopped`. `composedPath()` returns the dispatch path. `preventDefault()`, `stopPropagation()`, and `stopImmediatePropagation()` control dispatch. The class also exposes phase constants and the legacy `initEvent()`, `cancelBubble`, and `returnValue` members. |
| Event subclasses                 | `KeyboardEvent` carries key, code, location, repetition, composition state, and modifiers. `MouseEvent` carries buttons, supplied coordinates, modifiers, and `relatedTarget`. `FocusEvent` adds `relatedTarget`, `SubmitEvent` adds `submitter`, and `PopStateEvent` adds `state`. Each takes an event type and optional initialization options.                                                                                                                   |
| `element.click()`                | Dispatches a synthetic mouse click unless the control is disabled. Dispatching a runtime `MouseEvent("click")` directly can also activate a supported control with the original event. A canceled click suppresses or reverses its default action. A generic `Event("click")` only notifies listeners.                                                                                                                                                              |
| `new MutationObserver(callback)` | `observe(target, options)` tracks `childList`, `attributes`, or `characterData` changes, with optional `subtree`, `attributeFilter`, `attributeOldValue`, and `characterDataOldValue`. The callback receives `(records, observer)` in a microtask in the async scope that created the observer. `takeRecords()` drains pending entries and `disconnect()` stops observation.                                                                                        |
| `MutationRecord`                 | Each record includes `type`, `target`, `addedNodes`, `removedNodes`, `previousSibling`, `nextSibling`, `attributeName`, `attributeNamespace`, and `oldValue`. Node lists support indexing, iteration, and `item()`.                                                                                                                                                                                                                                                 |

Synthetic keyboard events reach the app's handlers without typing or editing the control. A script can assign `input.value` directly.

`MutationObserver` is a named package export for standalone documents and is also available on `window` for mounted apps. The [event](src/dom-events.ts) and [observer](src/dom-observer.ts) signatures define option and return types.

## SSR comparison

The last column covers setup, missing behavior, and any app or build changes needed for the chosen test or render. Setup includes making APIs available before the app first reads them and providing the scripts, assets, and data it uses. A local HTTP server is needed only when those resources require one and no existing endpoint or supported substitute provides them. A direct DOM test only needs the markup and startup path it exercises. HTML output requires serialization or a server renderer once the relevant content is ready.

**Request scope:** Renders that reuse the same module instance share its objects. For isolated renders, mutable data that belongs to one request needs request-local state. Apps that already separate that data and modules that share only read-only configuration need no change. A fresh DOM, page, or component tree does not by itself create fresh [Node.js module instances](https://nodejs.org/api/esm.html#urls) for code that still runs in the host.

| Library                                                                                                              | Objective                                                                                            | Tools                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | What's missing or must change for testing and SSR                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **NodeRuntime**                                                                                                      | Make SSR easy and let developers test compatible apps directly in Node.js without changing app code. | The Node.js caller invokes the app entry inside [`NodeRuntime.run()`](#request-scoped-rendering), which provides a session with its own window, URL, and storage. `installBrowser()` provides a shared environment. The DOM supports [simulated navigation](#location-and-history) and DOM events, including the cancelable `submit` event dispatched by `requestSubmit()`. [`fetch()` and `window.fetch()`](#global-fetch) resolve relative strings against the active environment's current URL. Use `element.outerHTML` for element markup or `domToHtml(document)` for a full document.                                                                                         | The caller supplies a mount node only if the app expects one that the initial DOM does not contain. An app that mounts directly into `document.body` needs no additional node. To trigger the app's submit handler, the app or test calls `form.requestSubmit()` instead of `form.submit()`.                                                                                                                                                                                                                                                                                                                                        |
| **Happy DOM**                                                                                                        | Emulate browser APIs in Node.js or render a page.                                                    | Global Registrator installs shared browser globals for a Node.js entry. [Server Renderer](https://github.com/capricorn86/happy-dom/wiki/Server-Renderer) accepts a URL or HTML and returns HTML in `content`. The emulated window provides Web Storage, configurable navigation, DOM events and forms, and [relative `fetch` resolution against `window.location.href`](https://raw.githubusercontent.com/capricorn86/happy-dom/master/packages/happy-dom/src/fetch/Request.ts). The [renderer](https://raw.githubusercontent.com/capricorn86/happy-dom/master/packages/%40happy-dom/server-renderer/src/ServerRendererBrowser.ts) can isolate pages and cookie storage separately. | The Server Renderer needs a URL that loads the app page or the page HTML with its URL. Under the [reviewed defaults](https://raw.githubusercontent.com/capricorn86/happy-dom/master/packages/happy-dom/src/browser/DefaultBrowserSettings.ts), the caller must enable JavaScript to run the app's page scripts. Interaction tests need a live DOM setup using `Window` or Global Registrator in place of the Server Renderer's HTML result.                                                                                                                                                                                         |
| **[jsdom](https://github.com/jsdom/jsdom#readme-ov-file)**                                                           | Emulate the DOM and web APIs in Node.js.                                                             | `JSDOM` provides a window with its own DOM and storage, same-document history, and DOM events, including submit events. `serialize()` returns HTML. Instances given the same cookie jar share cookies, and Node.js imports stay in the host.                                                                                                                                                                                                                                                                                                                                                                                                                                        | The caller supplies the app HTML only when the render or test depends on the app's page markup or page-script startup. The caller can supply that HTML directly or load it from a URL with `JSDOM.fromURL()`. Startup through a trusted classic page script requires `runScripts: "dangerously"` and subresource loading for an external script. If the page cannot load or run the app bundle, the caller must supply a compatible entry. Apps that use Web Storage need a non-opaque origin. Apps that call [`window.fetch`](https://github.com/jsdom/jsdom/issues/1724) need a client with URL resolution for relative requests. |
| **[LinkeDOM](https://github.com/WebReflection/linkedom#readme-ov-file)**                                             | Parse, manipulate, and serialize a DOM in Node.js.                                                   | `parseHTML()` creates a document and a [pseudo-window](https://raw.githubusercontent.com/WebReflection/linkedom/main/esm/interface/document.js). The DOM dispatches events with simplified bubbling, and `document.toString()` returns HTML. Documents can be separate even when pseudo-window writes or Node.js imports share state. The pseudo-window can expose the host's `fetch`.                                                                                                                                                                                                                                                                                              | The caller must supply any browser globals the app uses that LinkeDOM does not provide, such as Web Storage or routing globals. Relative requests through the host's `fetch` need an explicit URL base. LinkeDOM does not provide `form.requestSubmit()`, so tests that exercise app code calling it need a DOM that provides the method.                                                                                                                                                                                                                                                                                           |
| **[Playwright](https://playwright.dev/docs/evaluating) / [Puppeteer](https://pptr.dev/guides/javascript-execution)** | Automate a browser for testing or capture HTML from a running page.                                  | The browser runs the client entry with native storage, navigation, events, forms, and page `fetch` that uses the document base. `page.content()` captures the resulting HTML. Separate browser contexts isolate browser storage and cookies. The Node.js controller uses its own request client, and its modules remain outside that isolation.                                                                                                                                                                                                                                                                                                                                     | The integration needs access to a compatible browser. If the run opens the app at an HTTP(S) URL, a server must serve the app at that URL. If the run supplies the app's HTML and JavaScript directly, a server is needed only for assets or APIs the browser actually requests over HTTP(S). If the app requires same-origin HTTP(S) APIs, the app and those endpoints must be served from the same origin.                                                                                                                                                                                                                        |
| **[React DOM Server](https://react.dev/reference/react-dom/server)**                                                 | Render a React component tree to initial HTML.                                                       | The server entry renders components in Node.js through [`renderToString()`](https://react.dev/reference/react-dom/server/renderToString) or the [streaming renderer](https://react.dev/reference/react-dom/server/renderToPipeableStream). It can give each render its own tree and inputs.                                                                                                                                                                                                                                                                                                                                                                                         | A client-only app needs a server entry. The server render needs alternatives for browser-only APIs or data it uses, and a URL base for any relative requests. Interaction tests require the React client in a DOM or browser. Hydration tests also require the server HTML and `hydrateRoot()`.                                                                                                                                                                                                                                                                                                                                     |
| **[Vue SSR](https://vuejs.org/guide/scaling-up/ssr.html)**                                                           | Render a Vue app to initial HTML.                                                                    | The server entry invokes `createSSRApp()` and [`renderToString()`](https://vuejs.org/guide/scaling-up/ssr.html#rendering-an-app) in Node.js. The app, router, and stores can be created per request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | A client-only app needs a server entry. The server render needs alternatives for browser-only APIs or data it uses, and a URL base for any relative requests. The documented single-file component workflow needs an SSR build. Interaction tests require the Vue client in a DOM or browser. Hydration tests also require the server HTML and `createSSRApp().mount()`.                                                                                                                                                                                                                                                            |

**Hydration only:** To make native SSR output interactive, make the client bundle available to the browser. React uses [`hydrateRoot()`](https://react.dev/reference/react-dom/client/hydrateRoot) instead of `createRoot()`, and Vue uses `createSSRApp()` instead of `createApp()`. In both cases the first client render must match the server HTML.

## Consolidated benchmark results

These figures come from the December 16, 2026 benchmark run, which used the final NodeRuntime checkout and Chrome 157. The methodology and report live in the source checkout under `benchmarks/`.

**Average ops/s.** For each measured phase, the benchmark converts median latency to ops/s and averages the resulting rates across phases.

**Coverage.** The global WGM includes options with paired A/B results in all four cases: cold and warm first render, and cold and warm interactivity. Options with partial coverage still show results for the cases they completed.

**Global WGM.** The weighted geometric mean gives equal weight to the four cases. The fastest ranked option is `1.000`, and higher values indicate more slowdown.

| Option | First render (avg ops/s) | Interactivity (avg ops/s) | Coverage | Global WGM |
| --- | ---: | ---: | --- | ---: |
| noderuntime | 22778.7 | 7404.28 | Complete | 1.000 |
| linkedom | 20731.1 | 4096.56 | Complete | 2.44407 |
| happy-dom | 8312.65 | 3152.41 | Complete | 4.54507 |
| jsdom | 1943.82 | 1072.90 | Complete | 11.6220 |
| puppeteer | 576.664 | 525.299 | Complete | 14.7829 |
| playwright | 375.305 | 338.761 | Complete | 21.4336 |
| react-dom-server | 3920.14 | — | Partial: first-render / cold, first-render / warm | — |
| vue-ssr | 4685.59 | — | Partial: first-render / cold, first-render / warm | — |

**First render only:** React DOM Server and Vue SSR did not measure interactivity. These server renderers returned the initial HTML without a mounted app to receive the click, so neither option has an interactivity rate or a global WGM for the full scope. The source checkout's `benchmarks/RESULTS.md` records first-render measurements when that scenario is included in the run.

## Develop

1. Work from a clone of the [Node Web Session source repository](https://github.com/Masquerade-Circus/node-web-session) or a fork.
2. From the checkout root, use the pinned toolchain (`.nvmrc`, `package.json`, and `.bun-version`) to install locked dependencies and build the package:

   ```sh
   npm ci --ignore-scripts --workspaces=false --no-audit --no-fund
   bun run build
   ```

   The build writes the Node.js entries and TypeScript declarations to `dist/`.

3. From the checkout root, run `bun run test` for the module tests. Prepare all five projects as described in [App examples](#app-examples), then run `npm run test:examples` from the checkout root to test them with Node.js. Both steps must pass. In your pull request, describe what changed and how you verified it.

## License and origin

Node Web Session is licensed under [Apache-2.0](LICENSE).

Node Web Session adapts the Node runtime, `ServerStorage`, and lightweight DOM adapter from [Valyrian.js](https://github.com/Masquerade-Circus/valyrian.js) by Masquerade Circus. Other frameworks and tools can reuse the browser-like environment in Node.js without depending on Valyrian.js. The [NOTICE](NOTICE) records the origin and modifications for independent distribution.
