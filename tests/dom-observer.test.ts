import { describe, expect, test as it } from "bun:test";
import assert from "node:assert/strict";
import { Document, MutationObserver } from "node-web-session/source";

describe("SSR MutationObserver", () => {
  it("rejects contradictory or empty observation options without subscribing", async () => {
    const doc = new Document();
    const target = doc.createElement("main");
    const text = doc.createTextNode("draft");
    target.appendChild(text);
    let calls = 0;
    const observer = new MutationObserver(() => {
      calls += 1;
    });
    const invalid = [
      { label: "no mutation types", options: {} },
      { label: "old attributes explicitly disabled", options: { attributes: false, attributeOldValue: true } },
      { label: "filtered attributes explicitly disabled", options: { attributes: false, attributeFilter: ["class"] } },
      { label: "old character data explicitly disabled", options: { characterData: false, characterDataOldValue: true } },
    ];

    for (const { label, options } of invalid) {
      assert.throws(() => observer.observe(target, options), TypeError, label);
    }
    target.setAttribute("class", "ready");
    target.appendChild(doc.createElement("p"));
    text.data = "ready";
    expect(observer.takeRecords()).toHaveLength(0);
    await Promise.resolve();
    expect(calls).toBe(0);
  });

  it("clears pending notifications on disconnect and only delivers changes after observing again", async () => {
    const target = new Document().body;
    const deliveries: ReturnType<MutationObserver["takeRecords"]>[] = [];
    const observer = new MutationObserver((records) => deliveries.push(records));
    observer.observe(target, { attributes: true });
    target.setAttribute("data-state", "pending");

    observer.disconnect();
    target.setAttribute("data-state", "ignored");
    expect(observer.takeRecords()).toHaveLength(0);
    await Promise.resolve();
    expect(deliveries).toHaveLength(0);

    observer.observe(target, { attributes: true });
    target.setAttribute("data-state", "observed");
    await Promise.resolve();
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toHaveLength(1);
    expect(deliveries[0][0].target).toBe(target);
    expect(deliveries[0][0].attributeName).toBe("data-state");
    expect(deliveries[0][0].oldValue).toBeNull();
    expect(target.getAttribute("data-state")).toBe("observed");

    const peer = new MutationObserver(() => {});
    peer.observe(target, { attributes: true });
    observer.observe(target, { attributes: true, attributeOldValue: true });
    observer.disconnect();
    observer.disconnect();
    target.setAttribute("data-state", "peer-only");
    expect(observer.takeRecords()).toHaveLength(0);
    expect(peer.takeRecords().map((record) => record.attributeName)).toEqual(["data-state"]);
    peer.disconnect();
  });

  it("takes pending child mutations synchronously without delivering the drained records again", async () => {
    const doc = new Document();
    const target = doc.createElement("main");
    const child = doc.createElement("p");
    let calls = 0;
    const observer = new MutationObserver(() => {
      calls += 1;
    });
    observer.observe(target, { childList: true });
    target.append(child);

    const queued = observer.takeRecords();
    expect(queued).toHaveLength(1);
    expect(queued[0].type).toBe("childList");
    expect(queued[0].target).toBe(target);
    expect(Array.from(queued[0].addedNodes)).toEqual([child]);
    expect(child.parentNode).toBe(target);
    expect(observer.takeRecords()).toHaveLength(0);
    await Promise.resolve();
    expect(calls).toBe(0);
    observer.disconnect();
  });

  it("batches filtered subtree changes in mutation order and reports previous text and attribute values", async () => {
    const doc = new Document();
    const main = doc.createElement("main");
    const article = doc.createElement("article");
    const outside = doc.createElement("aside");
    const text = doc.createTextNode("draft");
    const marker = doc.createComment("start");
    const footer = doc.createElement("footer");
    doc.body.appendChild(main);
    doc.body.appendChild(outside);
    main.appendChild(article);
    article.appendChild(text);
    article.appendChild(marker);
    article.setAttribute("data-state", "old");
    const deliveries: ReturnType<MutationObserver["takeRecords"]>[] = [];
    const observer = new MutationObserver((records) => deliveries.push(records));
    observer.observe(main, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-state"],
      attributeOldValue: true,
      characterDataOldValue: true,
    });

    article.setAttribute("title", "filtered out");
    outside.setAttribute("data-state", "outside");
    article.setAttribute("data-state", "ready");
    text.data = "published";
    marker.data = "end";
    article.append(footer);

    expect(deliveries).toHaveLength(0);
    await Promise.resolve();
    expect(deliveries).toHaveLength(1);
    const [attribute, textChange, commentChange, insertion] = deliveries[0];
    expect(deliveries[0].map((record) => record.type)).toEqual([
      "attributes", "characterData", "characterData", "childList",
    ]);
    expect(attribute.target).toBe(article);
    expect(attribute.attributeName).toBe("data-state");
    expect(attribute.oldValue).toBe("old");
    expect(textChange.target).toBe(text);
    expect(textChange.oldValue).toBe("draft");
    expect(commentChange.target).toBe(marker);
    expect(commentChange.oldValue).toBe("start");
    expect(insertion.target).toBe(article);
    expect(Array.from(insertion.addedNodes)).toEqual([footer]);
    expect(insertion.previousSibling).toBe(marker);
    expect(insertion.nextSibling).toBeNull();
    expect(article.textContent).toBe("published");
    observer.disconnect();
  });

  it("records child moves and textContent replacement through the existing tree APIs", () => {
    const doc = new Document();
    const root = doc.createElement("main");
    const left = doc.createElement("section");
    const right = doc.createElement("section");
    const child = doc.createElement("p");
    root.appendChild(left);
    root.appendChild(right);
    left.appendChild(child);
    const observer = new MutationObserver(() => {});
    observer.observe(root, { childList: true, subtree: true });

    right.moveBefore(child, null);
    const moved = observer.takeRecords();
    expect(child.parentNode).toBe(right);
    expect(moved.some((record) => record.target === left && Array.from(record.removedNodes).includes(child))).toBe(true);
    expect(moved.some((record) => record.target === right && Array.from(record.addedNodes).includes(child))).toBe(true);

    right.textContent = "replaced";
    const replacement = observer.takeRecords();
    expect(replacement).toHaveLength(1);
    expect(replacement[0].target).toBe(right);
    expect(Array.from(replacement[0].removedNodes)).toEqual([child]);
    expect(Array.from(replacement[0].addedNodes)).toEqual([right.firstChild]);
    expect(right.textContent).toBe("replaced");
    expect(child.parentNode).toBeNull();
    observer.disconnect();
  });

  it("records each innerHTML replacement in one childList record with the old and new children", () => {
    const doc = new Document();
    const target = doc.body;
    target.innerHTML = "<p>draft</p>";
    const observer = new MutationObserver(() => {});
    observer.observe(target, { childList: true, subtree: true });

    for (const { markup, tags } of [
      { markup: "<article>published</article>", tags: ["ARTICLE"] },
      { markup: "<header>intro</header><main>content</main>", tags: ["HEADER", "MAIN"] },
      { markup: "plain text", tags: ["#text"] },
      { markup: "", tags: [] },
      { markup: "<footer>end</footer>", tags: ["FOOTER"] },
    ]) {
      const removed = [...target.childNodes];
      target.innerHTML = markup;
      const records = observer.takeRecords();
      expect(records).toHaveLength(1);
      const [record] = records;
      expect(record.type).toBe("childList");
      expect(record.target).toBe(target);
      expect([...record.removedNodes]).toEqual(removed);
      expect([...record.addedNodes]).toEqual(target.childNodes);
      expect(record.previousSibling).toBeNull();
      expect(record.nextSibling).toBeNull();
      expect(record.addedNodes.map((node) => node.nodeName)).toEqual(tags);
      expect(record.addedNodes.every((node) => node.parentNode === target && node.ownerDocument === doc)).toBe(true);
      expect(record.removedNodes.every((node) => node.parentNode === null)).toBe(true);
    }

    target.innerHTML = "";
    expect(observer.takeRecords()).toHaveLength(1);
    target.innerHTML = "";
    expect(observer.takeRecords()).toHaveLength(0);
    observer.disconnect();
  });
});
