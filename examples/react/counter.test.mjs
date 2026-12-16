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
