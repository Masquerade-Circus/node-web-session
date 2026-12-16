import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type * as Runtime from "node-web-session";
import type * as App from "./preact-app";

declare const browser: unknown;

const browserObjects = ["window", "document", "location", "history", "localStorage", "sessionStorage"] as const;
const exportedConstructors = [
  "Window", "Location", "History", "Storage",
  "Node", "Element", "Document", "DocumentFragment", "DocumentType", "HTMLFormElement", "HTMLIFrameElement",
  "HTMLTemplateElement", "SVGElement", "Attr", "CharacterData", "Text", "Comment",
  "Event", "EventTarget", "FocusEvent", "KeyboardEvent", "MouseEvent", "SubmitEvent", "PopStateEvent", "MutationObserver",
] as const;
const browserGlobals = ["browser", ...browserObjects, ...exportedConstructors];
const beforeImport = browserGlobals.map((name) => ({
  name,
  value: Reflect.get(globalThis, name),
  descriptor: Object.getOwnPropertyDescriptor(globalThis, name),
}));
const fetchBeforeImport = Object.getOwnPropertyDescriptor(globalThis, "fetch");
const require = createRequire(import.meta.url);
const scenario = process.argv[2];
const entry = process.argv[3];
const withNativeStorage = process.argv[4] === "native";
const app: typeof App = require("./preact-app.cjs");
const storageNames = ["localStorage", "sessionStorage"] as const;
const hostStorage = { localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage };

if (withNativeStorage) {
  for (const name of storageNames) {
    assert.equal(typeof hostStorage[name]?.setItem, "function", `the Node process must provide native ${name}`);
    hostStorage[name].setItem(app.preferenceKey, `host-${name}`);
  }
}

const runtime: typeof Runtime =
  entry === "esm"
    ? await import("./import-runtime.mjs")
    : require(entry === "umd" ? "node-web-session/dist/index.min.js" : "node-web-session");
const { NodeRuntime } = runtime;

function assertHostStorageUnchanged() {
  if (withNativeStorage) {
    for (const name of storageNames) {
      assert.equal(hostStorage[name].getItem(app.preferenceKey), `host-${name}`, `${name} on the host must stay intact`);
    }
  }
}

function assertAmbientRestored() {
  for (const { name, value } of beforeImport) {
    assert.equal(Reflect.get(globalThis, name), value, `${name} must retain its ambient value`);
  }
  assertHostStorageUnchanged();
}

function assertActiveBrowserGlobals() {
  assert.equal(browser, window, "browser and window must refer to the active environment");
  for (const name of [...browserObjects, ...exportedConstructors]) {
    assert.equal(Reflect.get(window, name), Reflect.get(globalThis, name), `window.${name} must match the global`);
  }
  for (const name of exportedConstructors) {
    assert.equal(typeof runtime[name], "function", `${name} must be available from the loaded package entry`);
    assert.equal(
      Reflect.get(globalThis, name),
      runtime[name],
      `${name} must match the constructor exported by the loaded runtime`,
    );
  }
  assert.equal(runtime.Storage, runtime.ServerStorage, "Storage must alias ServerStorage");

  const container = document.createElement("div");
  assert.equal(container instanceof SVGElement, false, "an HTML mount container must not be recognized as SVG");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const button = document.createElement("button");
  button.setAttribute("type", "button");
  const text = document.createTextNode("Save");
  const comment = document.createComment("mount marker");
  const template = document.createElement("template");
  const withDoctype = document.implementation.createHTMLDocument();
  for (const [name, instance] of [
    ["Window", window], ["Location", location], ["History", history],
    ["Storage", localStorage], ["Storage", sessionStorage],
    ["Document", document], ["Node", button], ["Element", button], ["SVGElement", svg],
    ["DocumentFragment", template.content], ["HTMLTemplateElement", template],
    ["HTMLFormElement", document.createElement("form")], ["DocumentType", withDoctype.doctype],
    ["Attr", button.attributes[0]], ["CharacterData", text], ["CharacterData", comment],
    ["Text", text], ["Comment", comment],
    ["EventTarget", window], ["EventTarget", document], ["EventTarget", button],
    ["HTMLIFrameElement", document.createElement("iframe")],
  ] as const) {
    assert.ok(instance instanceof runtime[name], `exported ${name} must recognize the object created by the runtime`);
  }

  const event = new Event("runtime-check", { cancelable: true });
  button.addEventListener("runtime-check", (received) => received.preventDefault());
  assert.equal(button.dispatchEvent(event), false, "an event from the active global constructor must reach the listener");
  assert.equal(event.target, button);
}

function assertAppPath(app: ReturnType<typeof App.readApp>, path: string) {
  assert.ok(app.browser, "the app must be able to read the bare browser global");
  assert.equal(app.path, path, "bare location must expose the current path");
  assert.equal(app.windowPath, path, "bare window must expose the current path");
}

function assertPreferences(
  actual: ReturnType<typeof App.readPreferences>,
  expected: { local: string | null; session: string | null } = { local: null, session: null },
) {
  assert.equal(actual.local, expected.local, "localStorage must expose only the current environment's preference");
  assert.equal(actual.windowLocal, expected.local, "window.localStorage must see the same local preference");
  assert.equal(actual.session, expected.session, "sessionStorage must expose only the current environment's preference");
  assert.equal(actual.windowSession, expected.session, "window.sessionStorage must see the same session preference");
}

async function withFetchServer(check: (fixture: { origin: string; requests: string[] }) => Promise<void>) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader("x-fetch-method", request.method ?? "");
    response.setHeader("x-fetch-test", request.headers["x-fetch-test"] ?? "");
    request.pipe(response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    await check({ origin: `http://127.0.0.1:${address.port}`, requests });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  }
}

assertAmbientRestored();
for (const { name, descriptor } of beforeImport) {
  assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, name), descriptor, `importing must not install ${name}`);
}
assert.deepEqual(
  Object.getOwnPropertyDescriptor(globalThis, "fetch"),
  fetchBeforeImport,
  "importing must leave host fetch unchanged",
);

if (scenario === "named-constructors") {
  NodeRuntime.run(assertActiveBrowserGlobals);
  assertAmbientRestored();
} else if (scenario === "no-base") {
  const preferences = { local: "compact", session: "editing" };
  await NodeRuntime.run(async () => {
    assertActiveBrowserGlobals();
    const mounted = app.mount();
    assertAppPath(mounted, "/");
    assert.equal(location.href, "https://runtime.invalid/");
    assertPreferences(mounted.preferences);
    app.savePreferences(preferences);
    app.navigate("standalone");
    await Promise.resolve();
    assertActiveBrowserGlobals();
    const after = app.readApp();
    assertAppPath(after, "/standalone");
    assert.equal(after.text, "/standalone");
    assert.equal(after.windowText, "/standalone");
    assertPreferences(app.readPreferences(), preferences);
  });
  assertAmbientRestored();

  const failure = new Error("app rejected");
  await assert.rejects(
    NodeRuntime.run(async () => {
      assertPreferences(app.readPreferences());
      app.savePreferences({ local: "temporary", session: "aborted" });
      app.navigate("aborted");
      throw failure;
    }),
    (error: unknown) => error === failure,
  );
  assertAmbientRestored();
} else if (scenario === "observer-overlap") {
  const gate = Promise.withResolvers<void>();
  const observeSession = (route: string) => NodeRuntime.run(async () => {
    const { target, records, callbackRoutes, observer } = app.mountWithObserver();
    try {
      await gate.promise;
      target.setAttribute("data-observed", route);
      assert.equal(records.length, 0, "mutation callbacks must not run synchronously");
      await Promise.resolve();

      assert.equal(records.length, 1, "the observer must only see its own mounted tree");
      assert.equal(records[0].target, target);
      assert.equal(records[0].attributeName, "data-observed");
      assert.equal(target.getAttribute("data-observed"), route);
      assert.deepEqual(callbackRoutes, [route]);
    } finally {
      observer.disconnect();
    }
  }, { url: `https://runtime.example.test${route}` });

  const sessions = Promise.all([observeSession("/left"), observeSession("/right")]);
  gate.resolve();
  await sessions;
  assertAmbientRestored();
} else if (scenario === "base" || scenario === "overlap") {
  const baseUrl = "https://runtime.example.test/start";
  NodeRuntime.installBrowser({ url: baseUrl });
  assertActiveBrowserGlobals();
  const mounted = app.mount();
  assertAppPath(mounted, "/start");
  assertPreferences(mounted.preferences);
  const basePreferences = { local: "full", session: "base-draft" };
  app.savePreferences(basePreferences);
  const baseEvents = app.listenForTraversal();
  app.navigate("base");
  const base = app.readApp();
  const baseHref = location.href;
  assertAppPath(base, "/base");
  assert.equal(base.text, "/base");
  assert.equal(base.windowText, "/base");

  if (scenario === "base") {
    assert.throws(() => NodeRuntime.installBrowser({ url: "not a URL" }), TypeError);
    let invalidMounts = 0;
    assert.throws(() => {
      NodeRuntime.run(() => {
        invalidMounts += 1;
        return app.mount();
      }, { url: "not a URL" });
    }, TypeError);
    assert.equal(invalidMounts, 0, "an invalid initial URL must not mount the app");
    assert.throws(() => NodeRuntime.resetHistory());
    await Promise.resolve();
    const next = app.readApp();
    assertAppPath(next, "/base");
    assert.equal(next.text, "/base");
    assert.equal(next.state, "base");
    assert.equal(location.href, baseHref);
    assertPreferences(app.readPreferences(), basePreferences);
  } else {
    const sessionUrl = "https://left.example.test:8443/account?tab=profile#summary";
    const gate = Promise.withResolvers<void>();
    const enterSession = ({ label, options }: { label: string; options?: { url: string } }) =>
      NodeRuntime.run(async () => {
        const initial = app.readApp();
        const initialHref = location.href;
        const mounted = app.mount();
        assertPreferences(mounted.preferences);
        app.savePreferences({ local: `${label}-view`, session: `${label}-draft` });
        const events = app.listenForTraversal();
        app.navigate(label);
        await gate.promise;
        const afterAwait = app.readApp();
        const preferences = app.readPreferences();

        history.back();
        // Read after the scheduled browser-style traversal event, if any.
        await new Promise((resolve) => setTimeout(resolve, 0));
        return {
          initial,
          initialHref,
          mounted,
          afterAwait,
          afterBack: app.readApp(),
          backHref: location.href,
          events,
          preferences,
        };
      }, options);

    const sessions = Promise.all([
      enterSession({ label: "left", options: { url: sessionUrl } }),
      enterSession({ label: "right" }),
    ]);
    const [during, [left, right]] = await Promise.all([
      Promise.resolve()
        .then(() => ({ page: app.readApp(), href: location.href, preferences: app.readPreferences() }))
        .finally(gate.resolve),
      sessions,
    ]);
    for (const { label, result, expectedUrl } of [
      { label: "left", result: left, expectedUrl: new URL(sessionUrl) },
      { label: "right", result: right, expectedUrl: new URL(baseUrl) },
    ]) {
      assert.equal(result.initialHref, expectedUrl.href, `${label} must start at its own configured URL`);
      assertAppPath(result.mounted, expectedUrl.pathname);
      assert.equal(result.mounted.text, expectedUrl.pathname);
      assert.equal(result.initial.text, null, "a session must start without another app's markup");
      assert.notEqual(result.initial.state, "base", "a session must not inherit the base history entry");
      assertAppPath(result.afterAwait, `/${label}`);
      assert.equal(result.afterAwait.text, `/${label}`);
      assert.equal(result.afterAwait.windowText, `/${label}`);
      assert.equal(result.afterAwait.state, label);
      assert.equal(result.afterAwait.length, result.initial.length + 1);
      assertAppPath(result.afterBack, expectedUrl.pathname);
      assert.equal(result.backHref, expectedUrl.href);
      assert.deepEqual(result.events, [result.initial.state]);
      assertPreferences(result.preferences, { local: `${label}-view`, session: `${label}-draft` });
    }

    for (const snapshot of [during.page, app.readApp()]) {
      assertAppPath(snapshot, "/base");
      assert.equal(snapshot.text, base.text);
      assert.equal(snapshot.windowText, base.windowText);
      assert.equal(snapshot.state, base.state);
      assert.equal(snapshot.length, base.length);
    }
    assert.equal(during.href, baseHref, "the base URL must stay visible while both sessions are active");
    assert.equal(location.href, baseHref, "the base URL must stay unchanged after both sessions complete");
    assert.deepEqual(baseEvents, [], "session traversal must not notify base listeners");
    assertPreferences(during.preferences, basePreferences);
    assertPreferences(app.readPreferences(), basePreferences);
    assert.equal(NodeRuntime.run(() => location.href), baseUrl, "the override must not change later defaults");
    assert.equal("runBrowser" in NodeRuntime, false, "the standalone consumer must have a single session entry point");
  }
  assertHostStorageUnchanged();
} else if (scenario === "fetch-host") {
  await withFetchServer(async ({ origin, requests }) => {
    await assert.rejects(fetch("/api/items"), TypeError);
    NodeRuntime.run(() => assert.equal(location.href, `${origin}/session/page`), { url: `${origin}/session/page` });

    await assert.rejects(fetch("/api/items"), TypeError);
    assert.deepEqual(requests, [], "a host-relative fetch must not reach the previous session's origin");
    const response = await fetch(`${origin}/host`);
    assert.equal(response.url, `${origin}/host`);
    assert.equal(response.ok, true);
  });
} else if (scenario === "fetch-overlap") {
  await withFetchServer(async ({ origin: sharedOrigin }) => {
    await withFetchServer(async ({ origin: otherOrigin }) => {
      NodeRuntime.installBrowser({ url: `${sharedOrigin}/shared/initial/page` });
      history.replaceState(null, "", "/shared/current/page");
      const gate = Promise.withResolvers<void>();
      const left = NodeRuntime.run(async () => {
        await gate.promise;
        return (await fetch("api/items")).url;
      }, { url: `${sharedOrigin}/left/page` });
      const right = NodeRuntime.run(async () => {
        await gate.promise;
        return (await window.fetch("api/items")).url;
      }, { url: `${otherOrigin}/right/page` });

      const shared = Promise.resolve()
        .then(async () => (await fetch("api/items")).url)
        .finally(gate.resolve);
      const [sharedUrl, leftUrl, rightUrl] = await Promise.all([shared, left, right]);
      assert.equal(sharedUrl, `${sharedOrigin}/shared/current/api/items`, "the shared URL stays active outside both sessions");
      assert.equal(leftUrl, `${sharedOrigin}/left/api/items`, "the left session uses its own path");
      assert.equal(rightUrl, `${otherOrigin}/right/api/items`, "the right session uses its own origin and path");
      assert.equal((await window.fetch("api/items")).url, `${sharedOrigin}/shared/current/api/items`);
    });
  });
} else if (scenario === "fetch-absolute") {
  await withFetchServer(async ({ origin: activeOrigin, requests: activeRequests }) => {
    await withFetchServer(async ({ origin }) => {
      await NodeRuntime.run(async () => {
        await assert.rejects(fetch("http:"), TypeError, "an invalid absolute URL must not resolve to the session page");
        await assert.rejects(window.fetch("http:"), TypeError, "the window alias must also reject an invalid absolute URL");
        const absolute = `${origin}/api/items?key=%2F`;
        for (const input of [absolute, new URL(absolute)]) {
          const response = await fetch(input);
          assert.equal(response.url, absolute, `absolute ${typeof input} input retains its destination`);
        }

        const request = new Request(absolute, {
          method: "POST",
          headers: { "x-fetch-test": "absolute" },
          body: "absolute payload",
        });
        const response = await fetch(request);
        assert.equal(response.url, absolute);
        assert.equal(response.headers.get("x-fetch-method"), "POST");
        assert.equal(response.headers.get("x-fetch-test"), "absolute");
        assert.equal(await response.text(), "absolute payload");

        assert.equal(await (await fetch("data:text/plain,native-fetch")).text(), "native-fetch");
      }, { url: `${activeOrigin}/session/page` });
      assert.deepEqual(activeRequests, [], "absolute fetch inputs must not be sent to the active origin");
    });
  });
} else if (scenario === "fetch-session") {
  await withFetchServer(async ({ origin, requests }) => {
    await NodeRuntime.run(async () => {
      assert.equal(window.fetch, globalThis.fetch, "both entry points must expose the same fetch function");
      const response = await fetch("/api/items", {
        method: "POST",
        headers: { "x-fetch-test": "relative" },
        body: "relative payload",
      });
      assert.equal(response.url, `${origin}/api/items`);
      assert.equal(response.headers.get("x-fetch-method"), "POST");
      assert.equal(response.headers.get("x-fetch-test"), "relative");
      assert.equal(await response.text(), "relative payload");

      assert.equal((await fetch("api/items")).url, `${origin}/initial/api/items`);
      history.pushState(null, "", "/account/settings");
      assert.equal((await window.fetch("api/items")).url, `${origin}/account/api/items`);
      location.assign("/settings/security");
      assert.equal((await fetch("?tab=profile")).url, `${origin}/settings/security?tab=profile`);
    }, { url: `${origin}/initial/page` });
    assert.deepEqual(requests, [
      "POST /api/items",
      "GET /initial/api/items",
      "GET /account/api/items",
      "GET /settings/security?tab=profile",
    ], "only explicit fetch calls should reach the server");
  });
} else if (scenario !== "import-only") {
  throw new Error(`Unknown app test scenario: ${scenario}`);
}

console.log(`checked ${scenario}`);
