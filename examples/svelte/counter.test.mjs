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
