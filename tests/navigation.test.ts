import { describe, expect, test as it } from "bun:test";
import assert from "node:assert/strict";
import { setImmediate as nextTurn } from "node:timers/promises";
import { type Location as RuntimeLocation, NodeRuntime, PopStateEvent as RuntimePopStateEvent } from "node-web-session/source";

describe("run navigation parity", () => {
  it("ignores out-of-range traversal without moving or emitting popstate", async () => {
    await NodeRuntime.run(async () => {
      const states: unknown[] = [];
      window.addEventListener("popstate", (event) => states.push(event.state));

      history.back();
      history.forward();
      history.go(-1);
      history.go(1);
      history.go(0);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(location.pathname).toBe("/start");
      expect(history.length).toBe(1);
      expect(history.state).toBeNull();
      expect(states).toEqual([]);
    }, { url: "https://example.test/start" });
  });

  it("rejects cross-origin history updates without changing the current entry", () => {
    NodeRuntime.run(() => {
      history.pushState("local", "", "/local");
      for (const method of ["pushState", "replaceState"] as const) {
        assert.throws(() => history[method]("other", "", "https://other.example.test/away"), { name: "SecurityError" });
        expect(location.pathname).toBe("/local");
        expect(history.length).toBe(2);
        expect(history.state).toBe("local");
      }
    }, { url: "https://example.test/start" });
  });

  it("exposes the configured URL and coherent navigation globals", () => {
    const url = new URL("https://example.test:8443/account?tab=profile#security");
    NodeRuntime.run(() => {
      expect(window.window).toBe(window);
      expect(window.document).toBe(document);
      expect(window.location).toBe(location);
      expect(window.history).toBe(history);
      expect(location.href).toBe("https://example.test:8443/account?tab=profile#security");
      expect(location.origin).toBe("https://example.test:8443");
      expect(location.hostname).toBe("example.test");
      expect(location.protocol).toBe("https:");
      expect(location.port).toBe("8443");
      expect(location.pathname).toBe("/account");
      expect(location.search).toBe("?tab=profile");
      expect(location.hash).toBe("#security");
    }, { url });
  });

  it("preserves push, replace, traversal, popstate and reset behavior", async () => {
    const url = "https://example.test/start?tab=profile#summary";
    await NodeRuntime.run(async () => {
      const page = document;
      const states: unknown[] = [];
      const pageEvents: string[] = [];
      const listener = (event: PopStateEvent) => states.push(event.state);
      window.addEventListener("popstate", listener);
      window.addEventListener("unload", (event) => pageEvents.push(event.type));
      window.addEventListener("hashchange", (event) => pageEvents.push(event.type));

      history.pushState("one", "", "/one?mode=edit#fields");
      expect(location.href).toBe("https://example.test/one?mode=edit#fields");
      history.replaceState("replaced", "", "/one?mode=view#summary");
      expect(history.length).toBe(2);
      expect(history.state).toBe("replaced");
      expect(document).toBe(page);
      expect(states).toEqual([]);

      await nextTurn();
      expect(pageEvents).toEqual([]);

      history.pushState("two", "", "/two");
      history.back();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(location.href).toBe("https://example.test/one?mode=view#summary");
      expect(history.state).toBe("replaced");

      history.forward();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(location.pathname).toBe("/two");
      expect(history.state).toBe("two");

      history.go(-2);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(location.href).toBe(url);
      expect(document).toBe(page);
      expect(states).toEqual(["replaced", "two", null]);

      history.replaceState("edited-start", "", "/edited-start");
      history.pushState("discarded", "", "/discarded");
      NodeRuntime.resetHistory();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(history.length).toBe(1);
      expect(history.state).toBeNull();
      expect(location.href).toBe(url);
      expect(document).toBe(page);
      expect(states).toEqual(["replaced", "two", null]);

      history.pushState("next", "", "/next");
      history.back();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(location.href).toBe(url);
      expect(states).toEqual(["replaced", "two", null, null]);
    }, { url });
  });

  it("delivers manually dispatched popstate only to registered listeners", () => {
    NodeRuntime.run(() => {
      const states: unknown[] = [];
      const listener = (event: PopStateEvent) => states.push(event.state);
      window.addEventListener("popstate", listener);
      expect(window.dispatchEvent(new RuntimePopStateEvent("popstate", { state: 2 }) as unknown as Event)).toBe(true);
      window.removeEventListener("popstate", listener);
      window.dispatchEvent(new RuntimePopStateEvent("popstate", { state: 3 }) as unknown as Event);
      expect(states).toEqual([2]);
    }, { url: "https://example.test/" });
  });
});

describe("local location navigation", () => {
  const start = "https://example.test/app/start";
  const navigations = [
    ["href", (url: string) => {
      location.href = url;
    }, 1],
    ["assign()", (url: string) => location.assign(url), 1],
    ["replace()", (url: string) => location.replace(url), 0],
  ] as const;

  it.each(navigations)("%s rejects a malformed URL before unloading or changing the entry", async (_method, navigate) => {
    await NodeRuntime.run(async () => {
      history.pushState("current", "", "current");
      history.pushState("forward", "", "forward");
      history.back();
      const page = document;
      const href = location.href;
      const events: string[] = [];
      window.addEventListener("unload", (event) => events.push(event.type));
      window.addEventListener("hashchange", (event) => events.push(event.type));

      expect(() => navigate("https://[")).toThrow();
      await nextTurn();

      expect(events).toEqual([]);
      expect(document).toBe(page);
      expect(location.href).toBe(href);
      expect(history.length).toBe(3);
      expect(history.state).toBe("current");
      history.forward();
      expect(history.state).toBe("forward");
    }, { url: start });
  });

  it.each([
    ["different tuple origins", start, "https://other.example.test/"],
    ["different opaque origins", "file:///app/start", "file:///app/next"],
  ])("does not switch to an origin the simulated history cannot represent: %s", (_reason, url, destination) => {
    NodeRuntime.run(() => {
      const page = document;
      let unloads = 0;
      window.addEventListener("unload", () => unloads++);

      assert.throws(() => location.assign(destination), { name: "SecurityError" });

      expect(unloads).toBe(0);
      expect(document).toBe(page);
      expect(location.href).toBe(url);
      expect(history.length).toBe(1);
    }, { url });
  });

  it.each(navigations)("%s keeps the mounted page on a fragment-only change", async (_method, navigate, addedEntries) => {
    await NodeRuntime.run(async () => {
      history.pushState(null, "", "current?tab=profile#summary");
      const page = document;
      const view = page.body.appendChild(page.createElement("main"));
      const oldURL = location.href;
      const newURL = "https://example.test/app/current?tab=profile#details";
      const changes: { oldURL: string; newURL: string }[] = [];
      let unloads = 0;
      window.addEventListener("unload", () => unloads++);
      window.addEventListener("hashchange", (event) => changes.push({ oldURL: event.oldURL, newURL: event.newURL }));
      const states: unknown[] = [];
      window.addEventListener("popstate", (event) => states.push(event.state));

      navigate("#details");
      await nextTurn();

      expect(unloads).toBe(0);
      expect(states).toEqual([]);
      expect(changes).toEqual([{ oldURL, newURL }]);
      expect(location.href).toBe(newURL);
      expect(history.length).toBe(2 + addedEntries);
      expect(document).toBe(page);
      expect(document.querySelector("main")).toBe(view);
    }, { url: start });
  });

  it("keeps setUrl as a location-only update", async () => {
    await NodeRuntime.run(async () => {
      history.replaceState("current", "");
      const page = document;
      const next = new URL("next", start);
      (location as unknown as RuntimeLocation).setUrl(next);

      expect(location.href).toBe(next.href);
      expect(document).toBe(page);
      expect(history.length).toBe(1);
      expect(history.state).toBe("current");

      history.pushState(null, "", "after");
      history.back();
      await nextTurn();
      expect(location.href).toBe(start);
    }, { url: start });
  });

  it.each(navigations)("%s unloads the outgoing page before activating the destination", async (_method, navigate, addedEntries) => {
    await NodeRuntime.run(async () => {
      history.pushState("current", "", "current");
      const page = document;
      const sourceWindow = window;
      const sourceURL = location.href;
      const view = page.body.appendChild(page.createElement("main"));
      window.addEventListener("unload", (event) => {
        expect(event.target).toBe(sourceWindow);
        expect(window.document).toBe(page);
        expect(document.querySelector("main")).toBe(view);
        expect(location.href).toBe(sourceURL);
        expect(history.state).toBe("current");
        expect(history.length).toBe(2);
        view.remove();
      });

      navigate("next?mode=view#details");
      await nextTurn();

      expect(page.querySelector("main")).toBeNull();
      expect(document).not.toBe(page);
      expect(window.document).toBe(document);
      expect(document.location).toBe(location);
      expect(location.href).toBe("https://example.test/app/next?mode=view#details");
      expect(history.length).toBe(2 + addedEntries);

      const destination = document;
      destination.body.textContent = "destination page";
      const traversalEvents: string[] = [];
      window.addEventListener("popstate", () => traversalEvents.push("popstate"));
      window.onunload = () => {
        expect(document).toBe(destination);
        expect(location.pathname).toBe("/app/next");
        traversalEvents.push("unload");
        window.addEventListener("popstate", () => traversalEvents.push("popstate"));
      };
      history.back();
      await nextTurn();
      expect(location.href).toBe(addedEntries === 1 ? sourceURL : start);
      expect(traversalEvents).toEqual(["unload"]);
      expect(document).not.toBe(destination);
      expect(document).not.toBe(page);
      expect(document.body.textContent).toBe("");
      history.forward();
      expect(location.pathname).toBe("/app/next");
      expect(document).not.toBe(destination);
      expect(document.body.textContent).toBe("");
    }, { url: start });
  });

  it("keeps the outgoing page if an unload listener throws and allows a retry", () => {
    NodeRuntime.run(() => {
      const page = document;
      const failure = new Error("app teardown failed");
      const fail = () => { throw failure; };
      window.addEventListener("unload", fail);

      assert.throws(() => location.assign("next"), (error) => error === failure);
      expect(document).toBe(page);
      expect(location.href).toBe(start);
      expect(history.length).toBe(1);

      window.removeEventListener("unload", fail);
      location.assign("next");
      expect(location.pathname).toBe("/app/next");
      expect(document).not.toBe(page);
    }, { url: start });
  });

  it("reloads the current entry into a fresh document for an explicit remount", async () => {
    await NodeRuntime.run(async () => {
      history.pushState("current", "", "current?tab=profile#summary");
      history.pushState("next", "", "next");
      history.back();
      await nextTurn();

      function mount() {
        const button = document.createElement("button");
        button.textContent = localStorage.getItem("theme");
        document.body.append(button);
        return button;
      }

      localStorage.setItem("theme", "dark");
      sessionStorage.setItem("draft", "saved");
      const page = document;
      const runtimeLocation = location as unknown as RuntimeLocation;
      const outgoingUrl = new URL(location.href);
      outgoingUrl.searchParams.set("preview", "1");
      runtimeLocation.setUrl(outgoingUrl);
      const href = outgoingUrl.href;
      const view = mount();
      const oldButton = page.body.appendChild(page.createElement("button"));
      const sourceWindow = window;
      let staleClicks = 0;
      window.addEventListener("click", () => staleClicks++);
      let unloads = 0;
      window.addEventListener("unload", (event) => {
        unloads++;
        expect(event.target).toBe(sourceWindow);
        expect(document).toBe(page);
        expect(document.querySelector("button")).toBe(view);
        expect(location.href).toBe(href);
        location.reload();
        history.replaceState("stale", "", "wrong");
        runtimeLocation.setUrl(new URL("changed-in-unload", start));
        outgoingUrl.pathname = "/mutated-in-unload";
        view.remove();
      });
      let checkedOutgoing = false;
      window.addEventListener("unload", () => {
        expect(location.href).toBe(href);
        expect(document).toBe(page);
        expect(history.state).toBe("current");
        checkedOutgoing = true;
      });

      location.reload();
      await nextTurn();

      expect(checkedOutgoing).toBe(true);
      expect(page.querySelector("button")).toBe(oldButton);
      expect(view.parentNode).toBeNull();
      expect(unloads).toBe(1);
      expect(document).not.toBe(page);
      expect(window.document).toBe(document);
      expect(document.defaultView).toBe(window);
      expect(window.location).toBe(location);
      expect(window.history).toBe(history);
      expect(document.location).toBe(location);
      expect(document.documentElement.localName).toBe("html");
      expect(document.head.parentElement).toBe(document.documentElement);
      expect(document.body.parentElement).toBe(document.documentElement);
      expect(document.head.childNodes.length).toBe(0);
      expect(document.body.childNodes.length).toBe(0);
      expect(location.href).toBe(href);
      expect(history.length).toBe(3);
      expect(history.state).toBe("current");
      expect(sessionStorage.getItem("draft")).toBe("saved");

      let freshClicks = 0;
      window.addEventListener("click", () => freshClicks++);
      const remounted = mount();
      expect(remounted.textContent).toBe("dark");
      remounted.click();
      expect(freshClicks).toBe(1);
      expect(staleClicks).toBe(0);
      oldButton.click();
      expect(freshClicks).toBe(1);

      history.forward();
      await nextTurn();
      expect(location.pathname).toBe("/app/next");
      expect(history.state).toBe("next");
    }, { url: start });
  });

  it("isolates navigation from an overlapping same-origin run", async () => {
    const gate = Promise.withResolvers<void>();
    const first = NodeRuntime.run(async () => {
      const page = document;
      localStorage.setItem("request", "first");
      sessionStorage.setItem("request", "first");
      await gate.promise;

      location.assign("first");
      await nextTurn();

      expect(document).not.toBe(page);
      expect(location.pathname).toBe("/app/first");
      expect(history.length).toBe(2);
      expect(localStorage.getItem("request")).toBe("first");
      expect(sessionStorage.getItem("request")).toBe("first");
    }, { url: start });
    const second = NodeRuntime.run(async () => {
      const page = document;
      let unloads = 0;
      window.addEventListener("unload", () => unloads++);
      page.body.textContent = "second request";
      localStorage.setItem("request", "second");
      sessionStorage.setItem("request", "second");
      await first;

      expect(unloads).toBe(0);
      expect(document).toBe(page);
      expect(document.body.textContent).toBe("second request");
      expect(location.href).toBe(start);
      expect(history.length).toBe(1);
      expect(localStorage.getItem("request")).toBe("second");
      expect(sessionStorage.getItem("request")).toBe("second");
    }, { url: start });

    gate.resolve();
    await Promise.all([first, second]);
  });

  it("does not request the simulated destination or load its HTML and script", async () => {
    const requests: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        requests.push(new URL(request.url).pathname);
        return new Response('<main id="remote-page"></main><script>localStorage.setItem("remote-script", "ran")</script>', {
          headers: { "content-type": "text/html" },
        });
      },
    });

    try {
      await NodeRuntime.run(async () => {
        for (const [method, navigate] of navigations) {
          navigate(`/${method}`);
        }
        location.reload();

        // A real loopback request confirms the fixture is reachable without involving a remote service.
        const control = await fetch(new URL("/control", server.url));
        expect(await control.text()).toContain("remote-page");

        expect(document.getElementById("remote-page")).toBeNull();
        expect(localStorage.getItem("remote-script")).toBeNull();
        expect(requests).toEqual(["/control"]);
      }, { url: new URL("/start", server.url) });
    } finally {
      await server.stop(true);
    }
  });
});
