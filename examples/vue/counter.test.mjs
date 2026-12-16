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
