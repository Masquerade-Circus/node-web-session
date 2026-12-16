import { expect, test as it } from "bun:test";
import assert from "node:assert/strict";
import { Document, Event, MouseEvent, NodeRuntime } from "node-web-session/source";

it("DOM events: ignores aborted registrations and distinguishes capture when removing a listener", () => {
  const target = new Document().createElement("button");
  const aborted = new AbortController();
  aborted.abort();
  const active = new AbortController();
  const calls: string[] = [];
  const listener = () => calls.push("kept");
  target.addEventListener("update", () => calls.push("pre-aborted"), { signal: aborted.signal });
  target.addEventListener("update", () => calls.push("removed by abort"), { signal: active.signal });
  target.addEventListener("update", listener, true);
  target.addEventListener("update", listener, false);
  target.addEventListener("update", listener, false);
  target.removeEventListener("update", listener, true);
  active.abort();

  target.dispatchEvent(new Event("update"));
  expect(calls).toEqual(["kept"]);
});

it("DOM events: once is removed before reentry and passive or noncancelable listeners cannot cancel", () => {
  const target = new Document().createElement("button");
  const results: boolean[] = [];
  let onceCalls = 0;
  target.addEventListener("update", () => {
    if (++onceCalls === 1) {
      results.push(target.dispatchEvent(new Event("update", { cancelable: true })));
    }
  }, { once: true });
  target.addEventListener("update", (event) => event.preventDefault(), { passive: true });
  const passive = new Event("update", { cancelable: true });
  expect(target.dispatchEvent(passive)).toBe(true);
  expect(passive.defaultPrevented).toBe(false);
  expect(results).toEqual([true]);
  expect(onceCalls).toBe(1);

  target.addEventListener("update", (event) => event.preventDefault());
  const noncancelable = new Event("update");
  expect(target.dispatchEvent(noncancelable)).toBe(true);
  expect(noncancelable.defaultPrevented).toBe(false);
  const cancelable = new Event("update", { cancelable: true });
  expect(target.dispatchEvent(cancelable)).toBe(false);
  expect(cancelable.defaultPrevented).toBe(true);
});

it("DOM events: stopping propagation keeps same-target peers unless immediate propagation stops", () => {
  for (const immediate of [false, true]) {
    const doc = new Document();
    assert.ok(doc.body);
    const button = doc.createElement("button");
    doc.body.appendChild(button);
    const order: string[] = [];
    button.addEventListener("update", (event) => {
      order.push("target");
      if (immediate) {
        event.stopImmediatePropagation();
      } else {
        event.stopPropagation();
      }
    });
    button.addEventListener("update", () => order.push("peer"));
    doc.body.addEventListener("update", () => order.push("parent"));
    button.dispatchEvent(new Event("update", { bubbles: true }));
    expect(order).toEqual(immediate ? ["target"] : ["target", "peer"]);
  }
});

it("DOM events: capture, target and bubble phases expose the correct target and path", () => {
  NodeRuntime.run(() => {
    const button = document.createElement("button");
    document.body.appendChild(button);
    const order: Array<[string, number]> = [];
    const observe = (target: EventTarget, label: string, capture: boolean) => {
      target.addEventListener("update", (event) => {
        expect(event.target).toBe(button);
        expect(event.currentTarget).toBe(target);
        expect(event.composedPath()[0]).toBe(button);
        expect(event.composedPath().at(-1)).toBe(window);
        order.push([label, event.eventPhase]);
      }, capture);
    };
    observe(window, "window capture", true);
    observe(document, "document capture", true);
    observe(button, "target capture", true);
    observe(button, "target listener", false);
    observe(document, "document bubble", false);
    observe(window, "window bubble", false);

    const bubbling = new globalThis.Event("update", { bubbles: true });
    button.dispatchEvent(bubbling);
    const captureAndTarget = [
      ["window capture", 1], ["document capture", 1], ["target capture", 2], ["target listener", 2],
    ];
    expect(order).toEqual([...captureAndTarget, ["document bubble", 3], ["window bubble", 3]]);
    expect(bubbling.eventPhase).toBe(0);
    expect(bubbling.currentTarget).toBeNull();
    order.length = 0;
    button.dispatchEvent(new globalThis.Event("update"));
    expect(order).toEqual(captureAndTarget);
  });
});

it("DOM events: EventTarget works with runtime events and on* handlers can be replaced or removed", () => {
  NodeRuntime.run(() => {
    const button = document.createElement("button");
    document.body.appendChild(button);
    expect(window.EventTarget).toBe(EventTarget);
    for (const target of [window, document, button]) {
      expect(target).toBeInstanceOf(EventTarget);
    }
    const standalone = new EventTarget();
    standalone.addEventListener("update", (event) => event.preventDefault());
    expect(standalone.dispatchEvent(new globalThis.Event("update", { cancelable: true }))).toBe(false);

    const calls: string[] = [];
    const related = document.body.appendChild(document.createElement("button"));
    const click = new MouseEvent("click", {
      cancelable: true,
      clientX: 24,
      clientY: 18,
      screenX: 120,
      screenY: 90,
      detail: 2,
      button: 0,
      buttons: 1,
      shiftKey: true,
      metaKey: true,
      relatedTarget: related,
    });
    button.onclick = () => calls.push("replaced");
    button.onclick = function (event) {
      expect(this).toBe(button);
      expect(event).toBe(click);
      expect(event).toBeInstanceOf(window.MouseEvent);
      expect([event.clientX, event.clientY, event.screenX, event.screenY]).toEqual([24, 18, 120, 90]);
      expect([event.detail, event.button, event.buttons]).toEqual([2, 0, 1]);
      expect([event.altKey, event.ctrlKey, event.metaKey, event.shiftKey]).toEqual([false, false, true, true]);
      expect(event.relatedTarget).toBe(related);
      expect(event.isTrusted).toBe(false);
      calls.push("click");
      return false;
    };
    button.oninput = () => calls.push("input");
    expect(button.dispatchEvent(click)).toBe(false);
    button.onclick = null;
    button.click();
    button.dispatchEvent(new globalThis.Event("input"));
    expect(calls).toEqual(["click", "input"]);
  });
});

it("DOM events: an input handler receives synthetic keyboard data and reads the assigned value", () => {
  NodeRuntime.run(() => {
    const input = document.body.appendChild(document.createElement("input"));
    input.value = "Draft";
    const keydown = new globalThis.KeyboardEvent("keydown", {
      key: "1",
      code: "Numpad1",
      location: 3,
      repeat: true,
      isComposing: true,
      altKey: true,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    const keyup = new window.KeyboardEvent("keyup", { key: "1", code: "Numpad1", location: 3, bubbles: true });
    const calls: string[] = [];
    input.onkeydown = function (event) {
      expect(this).toBe(input);
      expect(event).toBe(keydown);
      expect(event).toBeInstanceOf(window.KeyboardEvent);
      expect([event.key, event.code, event.location]).toEqual(["1", "Numpad1", 3]);
      expect([event.repeat, event.isComposing, event.isTrusted]).toEqual([true, true, false]);
      expect([event.altKey, event.ctrlKey, event.metaKey, event.shiftKey]).toEqual([true, true, false, false]);
      calls.push(input.value);
      event.preventDefault();
    };
    document.body.addEventListener("keyup", (event) => {
      expect(event).toBe(keyup);
      expect(event.target).toBe(input);
      expect([event.repeat, event.isComposing, event.altKey, event.ctrlKey]).toEqual([false, false, false, false]);
      calls.push(event.key);
    });

    expect(input.dispatchEvent(keydown)).toBe(false);
    expect(input.dispatchEvent(keyup)).toBe(true);
    expect(calls).toEqual(["Draft", "1"]);
  });
});
