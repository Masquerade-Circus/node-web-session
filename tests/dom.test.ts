import { describe, expect, test as it } from "bun:test";
import assert from "node:assert/strict";
import * as runtime from "node-web-session/source";

const { Document, DocumentFragment, Element, MutationObserver, NodeRuntime, domToHtml, htmlToDom } = runtime;

describe("SSR DOM compatibility", () => {
  it("rejects invalid insertion hierarchies without moving existing nodes", () => {
    const doc = new Document();
    const main = doc.createElement("main");
    const fragment = doc.createDocumentFragment();
    doc.body.appendChild(main);
    const invalid = [
      { label: "append an ancestor", insert: () => main.append(doc.body) },
      { label: "append a document to a fragment", insert: () => fragment.append(doc) },
      { label: "insert a parent before its child", insert: () => main.before(doc.body) },
      { label: "replace a child with its parent", insert: () => main.replaceWith(doc.body) },
    ];

    for (const { label, insert } of invalid) {
      assert.throws(insert, { name: "HierarchyRequestError" }, label);
      expect(doc.body.firstChild, label).toBe(main);
      expect(main.parentNode, label).toBe(doc.body);
      expect(fragment.firstChild, label).toBeNull();
    }
  });

  it("leaves the tree unchanged when before or replaceWith is called on a detached child", () => {
    const doc = new Document();
    const attached = doc.createElement("main");
    const detached = doc.createTextNode("draft");
    doc.body.appendChild(attached);

    detached.before("before", attached);
    detached.replaceWith(attached, "after");

    expect(doc.body.firstChild).toBe(attached);
    expect(doc.body.lastChild).toBe(attached);
    expect(detached.parentNode).toBeNull();
    expect(detached.textContent).toBe("draft");
  });

  it("rejects invalid class tokens without applying partial changes", () => {
    const element = new Document().createElement("main");
    element.className = "draft panel";
    const list = element.classList;
    const invalid = [
      { mutate: () => list.add("new", ""), name: "SyntaxError" },
      { mutate: () => list.remove("draft", "two tokens"), name: "InvalidCharacterError" },
      { mutate: () => list.replace("draft", ""), name: "SyntaxError" },
      { mutate: () => list.toggle("two tokens"), name: "InvalidCharacterError" },
    ];

    for (const { mutate, name } of invalid) {
      assert.throws(mutate, { name });
      expect(element.className).toBe("draft panel");
    }
    assert.throws(() => list.supports("panel"), TypeError);
  });

  it("ignores invalid CSS priority without overwriting the current inline declaration", () => {
    const element = new Document().createElement("main");
    element.style.setProperty("color", "red", "important");
    element.style.setProperty("color", "blue", "urgent");

    expect(element.style.getPropertyValue("color")).toBe("red");
    expect(element.style.getPropertyPriority("color")).toBe("important");
    expect(element.getAttribute("style")).not.toMatch(/blue/);
  });

  it("keeps comment markers in SSR output without including them in element text", () => {
    const doc = new Document();
    const main = doc.createElement("main");
    const marker = doc.createComment("mount boundary");
    main.append("before", marker, "after");

    expect(marker.nodeType).toBe(8);
    expect(marker.ownerDocument).toBe(doc);
    expect(marker.data).toBe("mount boundary");
    expect(main.textContent).toBe("beforeafter");
    expect(domToHtml(main)).toContain("before<!--mount boundary-->after");
  });

  it("transfers fragment children in order and appends strings as plain text", () => {
    const doc = new Document();
    const main = doc.createElement("main");
    const strong = doc.createElement("strong");
    const fragment = doc.createDocumentFragment();
    fragment.append("middle ", strong, " end");
    const fragmentText = fragment.firstChild;
    const fragmentTail = fragment.lastChild;
    main.append("<em>literal</em> ", fragment);

    expect(main.firstChild?.textContent).toBe("<em>literal</em> ");
    expect(main.firstChild?.nextSibling).toBe(fragmentText);
    expect(fragmentText?.nextSibling).toBe(strong);
    expect(strong.nextSibling).toBe(fragmentTail);
    expect(main.lastChild).toBe(fragmentTail);
    expect(fragment.firstChild).toBeNull();
    expect(main.querySelector("em")).toBeNull();
    expect(domToHtml(main)).toContain("&lt;em&gt;literal&lt;/em&gt;");
  });

  it("inserts before and replaces a comment child without cloning supplied nodes", () => {
    const doc = new Document();
    const main = doc.createElement("main");
    const marker = doc.createComment("placeholder");
    const tail = doc.createTextNode(" tail");
    const heading = doc.createElement("h1");
    const paragraph = doc.createElement("p");
    const fragment = doc.createDocumentFragment();
    fragment.appendChild(heading);
    main.appendChild(marker);
    main.appendChild(tail);

    marker.before("intro ", fragment);
    expect(fragment.firstChild).toBeNull();
    fragment.appendChild(paragraph);
    marker.replaceWith("body ", fragment);

    expect(main.firstChild?.textContent).toBe("intro ");
    expect(main.firstChild?.nextSibling).toBe(heading);
    expect(heading.nextSibling?.textContent).toBe("body ");
    expect(heading.nextSibling?.nextSibling).toBe(paragraph);
    expect(paragraph.nextSibling).toBe(tail);
    expect(main.lastChild).toBe(tail);
    expect(marker.parentNode).toBeNull();
    expect(fragment.firstChild).toBeNull();
  });

  it("traverses mixed siblings and keeps previously obtained element children live", () => {
    const doc = new Document();
    const main = doc.createElement("main");
    const prefix = doc.createTextNode("start");
    const first = doc.createElement("h1");
    const marker = doc.createComment("separator");
    const second = doc.createElement("p");
    const suffix = doc.createTextNode("end");
    const elements = main.children;
    for (const child of [prefix, first, marker, second, suffix]) {
      main.appendChild(child);
    }

    expect(main.firstChild).toBe(prefix);
    expect(prefix.previousSibling).toBeNull();
    expect(marker.previousSibling).toBe(first);
    expect(second.previousSibling).toBe(marker);
    expect(main.lastChild).toBe(suffix);
    expect(first.nextSibling).toBe(marker);
    expect(marker.nextSibling).toBe(second);
    expect(suffix.nextSibling).toBeNull();
    expect(main.firstElementChild).toBe(first);
    expect(first.nextElementSibling).toBe(second);
    expect(second.nextElementSibling).toBeNull();
    expect(elements.length).toBe(2);
    expect(elements[0]).toBe(first);
    expect(elements[1]).toBe(second);

    main.removeChild(first);
    expect(first.previousSibling).toBeNull();
    expect(marker.previousSibling).toBe(prefix);
    expect(elements.length).toBe(1);
    expect(elements[0]).toBe(second);
    expect(main.firstElementChild).toBe(second);
  });

  it("updates document ownership recursively when a detached subtree moves to another document", () => {
    const source = new Document();
    const destination = new Document();
    const main = source.createElement("main");
    const text = source.createTextNode("preview");
    const marker = source.createComment("boundary");
    const fragment = source.createDocumentFragment();
    main.appendChild(text);
    main.appendChild(marker);
    fragment.appendChild(main);

    expect(source.ownerDocument).toBeNull();
    expect(source.isConnected).toBe(true);
    expect(fragment.ownerDocument).toBe(source);
    expect(main.ownerDocument).toBe(source);
    expect(main.isConnected).toBe(false);
    expect(text.isConnected).toBe(false);

    source.body.appendChild(fragment);
    expect(text.isConnected).toBe(true);
    source.body.removeChild(main);
    expect(main.isConnected).toBe(false);
    expect(text.ownerDocument).toBe(source);

    destination.body.append(main);
    expect(source.body.firstChild).toBeNull();
    expect(destination.body.firstElementChild).toBe(main);
    for (const node of [main, text, marker]) {
      expect(node.ownerDocument).toBe(destination);
      expect(node.isConnected).toBe(true);
    }
  });

  it("exposes local names and namespaces separately from qualified names and the base URI, with SVGElement identity", () => {
    const doc = new Document();
    const html = doc.createElement("SECTION");
    const htmlNamespace = "http://www.w3.org/1999/xhtml";
    const svgNamespace = "http://www.w3.org/2000/svg";
    const { SVGElement } = runtime;
    assert.equal(typeof SVGElement, "function", "the runtime must export the SVGElement constructor");

    expect(html).not.toBeInstanceOf(SVGElement);
    expect(doc.createElementNS(htmlNamespace, "svg")).not.toBeInstanceOf(SVGElement);
    expect(doc.createElementNS(null, "svg")).not.toBeInstanceOf(SVGElement);
    expect(html.localName).toBe("section");
    expect(html.tagName).toBe("SECTION");
    expect(html.namespaceURI).toBe(htmlNamespace);

    const svg = doc.createElementNS(svgNamespace, "svg:linearGradient");
    expect(svg).toBeInstanceOf(SVGElement);
    expect(svg).toBeInstanceOf(Element);
    expect(svg.localName).toBe("linearGradient");
    expect(svg.tagName).toBe("svg:linearGradient");
    expect(svg.namespaceURI).toBe(svgNamespace);
    expect(svg.baseURI).not.toBe(svgNamespace);
  });

  it("preserves SVGElement identity in clones and deep imports of a mixed tree", () => {
    const source = new Document();
    const destination = new Document();
    const svgNamespace = "http://www.w3.org/2000/svg";
    const { SVGElement } = runtime;
    const container = source.createElement("div");
    const svg = source.createElementNS(svgNamespace, "svg");
    const circle = source.createElementNS(svgNamespace, "circle");
    svg.appendChild(circle);
    container.appendChild(svg);

    for (const { label, copy } of [
      { label: "cloneNode(true)", copy: container.cloneNode(true) },
      { label: "importNode(true)", copy: destination.importNode(container, true) },
    ]) {
      expect(copy, label).not.toBeInstanceOf(SVGElement);
      const copiedSvg = copy.firstChild;
      expect(copiedSvg, label).not.toBe(svg);
      expect(copiedSvg, label).toBeInstanceOf(SVGElement);
      expect(copiedSvg?.firstChild, label).not.toBe(circle);
      expect(copiedSvg?.firstChild, label).toBeInstanceOf(SVGElement);
    }

    const shallow = svg.cloneNode();
    expect(shallow).not.toBe(svg);
    expect(shallow).toBeInstanceOf(SVGElement);
    expect(shallow.firstChild).toBeNull();
  });

  it("uses the same attribute value in DOM reads and escaped HTML after an Attr write", () => {
    const element = new Document().createElement("main");
    element.setAttribute("title", "draft");
    const attr = element.attributes[0];
    expect(attr.name).toBe("title");
    expect(attr.value).toBe("draft");

    attr.value = "A & B";
    expect(element.getAttribute("title")).toBe("A & B");
    expect(domToHtml(element)).toContain('title="A &amp; B"');
    element.setAttribute("title", "published");
    expect(attr.value).toBe("published");
  });

  it("creates an independent HTML document without replacing the active document", () => {
    NodeRuntime.run(() => {
      const active = document;
      const titled = active.implementation.createHTMLDocument("Account & settings");
      const untitled = active.implementation.createHTMLDocument();
      titled.body.append("preview");

      expect(titled.doctype?.name).toBe("html");
      expect(titled.firstChild).toBe(titled.doctype);
      expect(titled.firstChild?.nextSibling).toBe(titled.documentElement);
      expect(titled.head.parentNode).toBe(titled.documentElement);
      expect(titled.body.ownerDocument).toBe(titled);
      expect(titled.head.querySelector("title")?.textContent).toBe("Account & settings");
      expect(untitled.head.querySelector("title")).toBeNull();
      expect(titled.documentElement?.outerHTML).toContain("<title>Account &amp; settings</title>");
      expect(titled.body.textContent).toBe("preview");
      expect(document).toBe(active);
      expect(active.body.textContent).toBe("");
    });
  });

  it("mounts and serializes through the current head and body after replacing the SSR root", () => {
    NodeRuntime.run(() => {
      const doc = document as unknown as runtime.Document;
      const previous = doc.documentElement;
      assert.ok(previous);
      previous.append("old root content");
      const replacement = doc.createElement("html");
      const head = doc.createElement("head");
      const body = doc.createElement("body");
      replacement.append(head, body);
      previous.replaceWith(replacement);

      const main = doc.createElement("main");
      main.textContent = "new root content";
      const title = doc.createElement("title");
      title.textContent = "New page";
      assert.ok(doc.head);
      assert.ok(doc.body);
      doc.head.append(title);
      doc.body.append(main);

      expect(main.isConnected).toBe(true);
      expect(title.parentNode).toBe(head);
      expect(main.parentNode).toBe(body);
      expect(previous.isConnected).toBe(false);
      const current = doc.documentElement;
      expect(current).toBe(replacement);
      assert.ok(current);
      const html = `<!doctype html>${domToHtml(current)}`;
      expect(html).toContain("<title>New page</title>");
      expect(html).toContain("<main>new root content</main>");
      expect(html).not.toContain("old root content");

      replacement.remove();
      expect(doc.documentElement).toBeNull();
      expect(doc.head).toBeNull();
      expect(doc.body).toBeNull();
    });
  });

  it("keeps class tokens live across attribute writes and classList operations", () => {
    const element = new Document().createElement("main");
    const list = element.classList;
    element.setAttribute("class", "draft   panel draft");
    expect(Array.from(list)).toEqual(["draft", "panel"]);
    expect(list.contains("draft")).toBe(true);

    list.add("visible", "panel");
    list.remove("draft", "absent");
    expect(list.replace("absent", "unused")).toBe(false);
    expect(list.replace("panel", "card")).toBe(true);
    expect(list.toggle("selected")).toBe(true);
    expect(list.toggle("selected")).toBe(false);
    expect(list.toggle("visible", false)).toBe(false);
    expect(list.toggle("ready", true)).toBe(true);
    expect(list.toggle("ready", true)).toBe(true);
    expect(element.getAttribute("class")).toBe("card ready");
    expect(list.length).toBe(2);
    expect(list.item(1)).toBe("ready");
    expect(list.item(2)).toBeNull();
    expect(Array.from(list.keys())).toEqual([0, 1]);
    expect(Array.from(list.values())).toEqual(["card", "ready"]);
    expect(Array.from(list.entries())).toEqual([[0, "card"], [1, "ready"]]);
    const visited: string[] = [];
    list.forEach((token) => visited.push(token));
    expect(visited).toEqual(["card", "ready"]);

    list.value = "published";
    expect(element.className).toBe("published");
    expect(list.contains("card")).toBe(false);
    expect(domToHtml(element)).toContain('class="published"');
  });
});

describe("DOM namespaced attributes", () => {
  it("rejects a qualified attribute without a namespace and leaves existing values intact", () => {
    const element = new Document().createElementNS("http://www.w3.org/2000/svg", "use");
    element.setAttribute("href", "#plain");
    assert.throws(() => element.setAttributeNS(null, "xlink:href", "#invalid"), { name: "NamespaceError" });
    expect(element.getAttribute("href")).toBe("#plain");
    expect(element.getAttribute("xlink:href")).toBeNull();
  });

  it("updates and removes an SVG link by namespace and local name without losing an unqualified attribute", () => {
    const doc = new Document();
    const use = doc.createElementNS("http://www.w3.org/2000/svg", "use");
    const xlink = "http://www.w3.org/1999/xlink";
    use.setAttribute("href", "#plain");
    use.setAttributeNS(xlink, "xlink:href", "#old");
    use.setAttributeNS(xlink, "xlink:href", "#new");
    expect(use.getAttributeNS(xlink, "href")).toBe("#new");
    expect(use.getAttributeNS(null, "href")).toBe("#plain");
    expect(domToHtml(use)).toContain('xlink:href="#new"');
    const copy = doc.implementation.createHTMLDocument().importNode(use);
    assert.ok(copy instanceof Element);
    expect(copy.getAttributeNS(xlink, "href")).toBe("#new");

    use.removeAttributeNS(xlink, "href");
    expect(use.getAttributeNS(xlink, "href")).toBeNull();
    expect(use.getAttribute("href")).toBe("#plain");
    expect(domToHtml(use)).not.toContain("xlink:href");
    expect(copy.getAttributeNS(xlink, "href")).toBe("#new");
  });
});

describe("Document.importNode", () => {
  it("rejects documents and non-node values without altering either tree", () => {
    const source = new Document();
    const destination = new Document();
    const sourceRoot = source.documentElement;
    const destinationRoot = destination.documentElement;
    assert.ok(sourceRoot && destinationRoot);

    assert.throws(() => destination.importNode(source, true), { name: "NotSupportedError" });
    assert.throws(() => destination.importNode(null as never), TypeError);
    assert.throws(() => destination.importNode({} as never), TypeError);

    expect(source.firstChild).toBe(sourceRoot);
    expect(sourceRoot.parentNode).toBe(source);
    expect(source.body?.firstChild).toBeNull();
    expect(destination.firstChild).toBe(destinationRoot);
    expect(destination.lastChild).toBe(destinationRoot);
    expect(destination.body?.firstChild).toBeNull();
  });

  it("imports a shallow element by default or with false and retains its namespace, attributes and SVGElement identity", () => {
    const source = new Document();
    const destination = new Document();
    const svgNamespace = "http://www.w3.org/2000/svg";
    const original = source.createElementNS(svgNamespace, "svg:g");
    original.setAttribute("data-state", "draft");
    const child = source.createElementNS(svgNamespace, "svg:circle");
    original.appendChild(child);

    for (const { label, copy } of [
      { label: "deep omitted", copy: destination.importNode(original) },
      { label: "deep false", copy: destination.importNode(original, false) },
    ]) {
      assert.ok(copy instanceof Element, label);
      expect(copy, label).toBeInstanceOf(runtime.SVGElement);
      expect(copy, label).not.toBe(original);
      expect(copy.ownerDocument, label).toBe(destination);
      expect(copy.parentNode, label).toBeNull();
      expect(copy.firstChild, label).toBeNull();
      expect(copy.tagName, label).toBe("svg:g");
      expect(copy.localName, label).toBe("g");
      expect(copy.namespaceURI, label).toBe(svgNamespace);
      expect(copy.getAttribute("data-state"), label).toBe("draft");
      copy.setAttribute("data-state", "published");
      expect(original.getAttribute("data-state"), label).toBe("draft");
    }
    expect(original.firstChild).toBe(child);
    expect(child.ownerDocument).toBe(source);
  });

  it("imports a deep copy that belongs to the destination before insertion without moving the original", () => {
    const source = new Document();
    const destination = new Document();
    assert.ok(source.body && destination.body);
    const original = source.createElement("article");
    original.id = "card";
    const heading = source.createElement("h2");
    const text = source.createTextNode("Preview");
    heading.appendChild(text);
    original.appendChild(heading);
    source.body.appendChild(original);

    const copy = destination.importNode(original, true);
    const copiedHeading = copy.firstChild;
    const copiedText = copiedHeading?.firstChild;
    expect(copy).not.toBe(original);
    expect(copiedHeading).not.toBe(heading);
    expect(copiedText).not.toBe(text);
    for (const node of [copy, copiedHeading, copiedText]) {
      expect(node?.ownerDocument).toBe(destination);
    }
    expect(copy.parentNode).toBeNull();
    expect(copy.isConnected).toBe(false);
    expect(destination.getElementById("card")).toBeNull();
    expect(source.getElementById("card")).toBe(original);
    expect(original.cloneNode(true).ownerDocument).toBe(source);

    destination.body.appendChild(copy);
    expect(destination.getElementById("card")).toBe(copy);
    expect(copiedHeading?.textContent).toBe("Preview");
    expect(heading.firstChild).toBe(text);
    expect(text.ownerDocument).toBe(source);
    expect(original.parentNode).toBe(source.body);
    expect(original.ownerDocument).toBe(source);
  });

  it("imports a template's content fragment for insertion while retaining the source fragment", () => {
    const source = new Document();
    const destination = new Document();
    const { content } = source.createElement("template");
    const marker = source.createComment("boundary");
    const paragraph = source.createElement("p");
    paragraph.textContent = "Preview";
    content.append(marker, paragraph);

    const shallow = destination.importNode(content, false);
    expect(shallow).toBeInstanceOf(DocumentFragment);
    expect(shallow.ownerDocument).toBe(destination);
    expect(shallow.firstChild).toBeNull();

    const copy = destination.importNode(content, true);
    expect(copy).toBeInstanceOf(DocumentFragment);
    expect(copy).not.toBe(content);
    expect(copy.ownerDocument).toBe(destination);
    expect(copy.parentNode).toBeNull();
    expect(copy.firstChild).not.toBe(marker);
    expect(copy.firstChild?.ownerDocument).toBe(destination);
    expect(copy.lastChild?.ownerDocument).toBe(destination);

    assert.ok(destination.body);
    destination.body.appendChild(copy);
    expect(domToHtml(destination.body)).toContain("<!--boundary--><p>Preview</p>");
    expect(copy.firstChild).toBeNull();
    expect(content.firstChild).toBe(marker);
    expect(content.lastChild).toBe(paragraph);
    expect(paragraph.ownerDocument).toBe(source);
  });

  it("imports a template with its content in a separate fragment only on a deep copy", () => {
    const source = new Document();
    const destination = new Document();
    const template = source.createElement("template");
    const paragraph = source.createElement("p");
    paragraph.id = "preview";
    template.content.appendChild(paragraph);

    const shallow = destination.importNode(template);
    assert.ok("content" in shallow && shallow.content instanceof DocumentFragment);
    expect(shallow.content.firstChild).toBeNull();

    const copy = destination.importNode(template, true);
    assert.ok("content" in copy && copy.content instanceof DocumentFragment);
    expect(copy.ownerDocument).toBe(destination);
    expect(copy.firstChild).toBeNull();
    expect(copy.content).not.toBe(template.content);
    expect(copy.content.ownerDocument).toBe(destination);
    expect(copy.content.firstChild?.ownerDocument).toBe(destination);
    expect(copy.content.firstChild?.isConnected).toBe(false);
    expect(copy.content.querySelector("#preview")).not.toBeNull();
    expect(paragraph.ownerDocument).toBe(source);
    expect(paragraph.parentNode).toBe(template.content);
  });

  it("imports a doctype independently of its source document", () => {
    const source = new Document().implementation.createHTMLDocument();
    const destination = new Document();
    const doctype = source.doctype;
    assert.ok(doctype);

    const copy = destination.importNode(doctype);
    expect(copy).not.toBe(doctype);
    expect(copy.nodeType).toBe(10);
    expect(copy.ownerDocument).toBe(destination);
    expect(copy.parentNode).toBeNull();
    expect(destination.doctype).toBeNull();
    expect(doctype.parentNode).toBe(source);
    expect(doctype.ownerDocument).toBe(source);

    destination.insertBefore(copy, destination.documentElement);
    expect(destination.doctype).toBe(copy);
    expect(destination.doctype?.name).toBe("html");
    expect(domToHtml(destination).startsWith("<!DOCTYPE html>")).toBe(true);
  });
});

describe("lightweight DOM parity", () => {
  it("rejects unsupported selectors without changing the matched tree", () => {
    const document = new Document();
    document.body.innerHTML = '<form><button type="submit">Send</button></form>';

    for (const selector of ["", "form > button", "input, button", "button:first-child", "[type=submit]"]) {
      expect(() => document.querySelector(selector), selector).toThrow(SyntaxError);
      expect(() => document.querySelectorAll(selector), selector).toThrow(SyntaxError);
    }
    expect(document.querySelector('form button[type="submit"]')?.textContent).toBe("Send");
  });

  it("finds connected nodes and scopes supported selectors in document order", () => {
    const document = new Document();
    document.body.innerHTML = [
      '<h1 id="title">Account</h1>',
      '<form id="contact"><input class="field" name="email" data-floating />',
      '<button class="action" type="submit">Send</button></form>',
      '<button class="action" type="button">Outside</button>',
    ].join("");
    const detached = document.createElement("section");
    detached.id = "detached";
    const form = document.querySelector("form")!;
    const field = form.querySelector('input[name="email"]');
    const fragment = document.createDocumentFragment();
    const fragmentButton = document.createElement("button");
    fragmentButton.className = "action";
    fragment.appendChild(fragmentButton);

    expect(document.body.parentNode).toBe(document.documentElement);
    expect(document.getElementById("title")?.textContent).toBe("Account");
    expect(document.getElementById("detached")).toBeNull();
    expect(document.querySelector(".field")).toBe(field);
    expect(document.querySelector("[data-floating]")).toBe(field);
    expect(document.querySelectorAll('form button[type="submit"]').map((button) => button.textContent)).toEqual([
      "Send",
    ]);
    expect(document.querySelectorAll(".action").map((button) => button.textContent)).toEqual(["Send", "Outside"]);
    expect(form.querySelector("#title")).toBeNull();
    expect(fragment.querySelector(".action")).toBe(fragmentButton);
  });

  it("parses mixed content and multiple roots without losing text or attributes", () => {
    const result = htmlToDom('Hello <main id="body"><img src="test.png" />Goodbye</main> today.');
    if (!(result instanceof DocumentFragment)) {
      throw new Error("Mixed top-level content must be returned as a document fragment");
    }

    expect(result.childNodes.map((node) => node.textContent)).toEqual(["Hello ", "Goodbye", " today."]);
    expect(result.querySelector("main")?.getAttribute("id")).toBe("body");
    expect(result.querySelector("img")?.getAttribute("src")).toBe("test.png");
  });

  it("keeps template.innerHTML replacements in the same fragment outside the document tree", () => {
    const doc = new Document();
    const template = doc.createElement("template");
    assert.ok(doc.body);
    doc.body.appendChild(template);
    assert.ok("content" in template && template.content instanceof DocumentFragment);
    const { content } = template;
    expect(content.firstChild).toBeNull();

    template.innerHTML = '<p id="card">Draft</p>';
    const draft = content.firstElementChild;
    expect(template.firstChild).toBeNull();
    expect(doc.getElementById("card")).toBeNull();
    expect(draft?.isConnected).toBe(false);
    expect(draft?.textContent).toBe("Draft");

    template.innerHTML = '<p id="card">Published</p>';
    expect(template.content).toBe(content);
    expect(draft?.parentNode).toBeNull();
    expect(content.firstChild?.textContent).toBe("Published");
    expect(doc.getElementById("card")).toBeNull();
  });

  it("parses template contents separately but preserves them in serialized HTML", () => {
    const doc = new Document();
    assert.ok(doc.body);
    doc.body.innerHTML = '<template id="card"><article><h2>Preview</h2></article></template><p>Outside</p>';

    const template = doc.getElementById("card");
    assert.ok(template && "content" in template && template.content instanceof DocumentFragment);
    expect(doc.querySelector("article")).toBeNull();
    expect(doc.body.textContent).toBe("Outside");
    expect(template.content.querySelector("h2")?.textContent).toBe("Preview");
    expect(template.innerHTML).toBe("<article><h2>Preview</h2></article>");
    expect(domToHtml(doc)).toContain('<template id="card"><article><h2>Preview</h2></article></template>');
  });

  it("clones template content independently so a copy can be inserted without moving the source", () => {
    const doc = new Document();
    const template = doc.createElement("template");
    template.innerHTML = '<article id="copy"><h2>Preview</h2></article>';
    assert.ok("content" in template && template.content instanceof DocumentFragment);
    const original = template.content.firstChild;
    assert.ok(original);

    const shallow = template.cloneNode(false);
    assert.ok("content" in shallow && shallow.content instanceof DocumentFragment);
    expect(shallow.content.firstChild).toBeNull();

    const deep = template.cloneNode(true);
    assert.ok("content" in deep && deep.content instanceof DocumentFragment);
    const copy = deep.content.firstChild;
    assert.ok(copy);
    expect(copy).not.toBe(original);
    assert.ok(doc.body);
    doc.body.appendChild(deep.content);

    expect(doc.getElementById("copy")).toBe(copy);
    expect(doc.querySelector("article h2")?.textContent).toBe("Preview");
    expect(deep.content.firstChild).toBeNull();
    expect(template.content.firstChild).toBe(original);
    expect(original.isConnected).toBe(false);
  });

  it("clears existing children with setHTML and leaves an already empty element unchanged", () => {
    const target = new Document().createElement("main");
    target.innerHTML = "<p>Draft preview</p>";
    const previous = target.firstChild;
    assert.ok(previous);
    const observer = new MutationObserver(() => {});
    observer.observe(target, { childList: true });

    try {
      target.setHTML("");
      expect(target.firstChild).toBeNull();
      expect(previous.parentNode).toBeNull();
      expect(observer.takeRecords()).toHaveLength(1);

      target.setHTML("");
      expect(target.firstChild).toBeNull();
      expect(observer.takeRecords()).toHaveLength(0);
    } finally {
      observer.disconnect();
    }
  });

  it("replaces children with trusted HTML through setHTML for SSR", () => {
    const doc = new Document();
    const target = doc.createElement("main");
    assert.ok(doc.body);
    doc.body.appendChild(target);
    target.innerHTML = "<p>Draft preview</p>";
    const previous = target.firstChild;
    assert.ok(previous);

    target.setHTML('Intro <h1 id="title">Server preview</h1><p>Account details</p>');

    expect(previous.parentNode).toBeNull();
    expect(target.firstChild?.textContent).toBe("Intro ");
    expect(doc.getElementById("title")?.textContent).toBe("Server preview");
    expect(target.lastChild?.textContent).toBe("Account details");
    const html = domToHtml(doc);
    expect(html).toContain('Intro <h1 id="title">Server preview</h1><p>Account details</p>');
    expect(html).not.toContain("Draft preview");
  });

  it("normalizes attributes and escapes serialized text and attribute values", () => {
    const document = new Document();
    const element = document.createElement("div");
    expect(element.getAttribute("data-index")).toBeNull();
    element.setAttribute("data-index", 0);
    expect(element.getAttribute("data-index")).toBe("0");
    element.removeAttribute("data-index");
    expect(element.getAttribute("data-index")).toBeNull();

    element.setAttribute("title", "A & B");
    element.textContent = "1 < 2";
    const html = domToHtml(element);
    expect(html).toContain('title="A &amp; B"');
    expect(html).toContain(">1 &lt; 2<");
  });

  it("updates the style attribute when a declaration is assigned or changed", () => {
    const document = new Document();
    const element = document.createElement("div");
    element.style = "color: red; font-size: 12px";
    expect(element.getAttribute("style")).toMatch(/color:\s*red/);
    expect(element.getAttribute("style")).toMatch(/font-size:\s*12px/);

    element.style.color = "blue";
    expect(element.getAttribute("style")).toMatch(/color:\s*blue/);
    expect(element.getAttribute("style")).not.toMatch(/color:\s*red/);

    expect(element.style.getPropertyValue("font-size")).toBe("12px");
    expect(element.style.getPropertyPriority("font-size")).toBe("");
    element.style.setProperty("color", "green", "important");
    expect(element.style.getPropertyValue("color")).toBe("green");
    expect(element.style.getPropertyPriority("color")).toBe("important");
    expect(domToHtml(element)).toMatch(/color:\s*green\s*!important/);

    expect(element.style.removeProperty("color")).toBe("green");
    expect(element.style.removeProperty("color")).toBe("");
    expect(element.style.getPropertyValue("color")).toBe("");
    expect(element.style.getPropertyPriority("color")).toBe("");
    expect(element.getAttribute("style")).not.toMatch(/color:/);
    expect(element.getAttribute("style")).toMatch(/font-size:\s*12px/);
  });

  it("suppresses disabled button clicks without suppressing enabled clicks", () => {
    const document = new Document();
    const button = document.createElement("button");
    document.body.appendChild(button);
    const targets: unknown[] = [];
    const listener = { handleEvent: (event: { currentTarget: unknown }) => targets.push(event.currentTarget) };
    document.body.addEventListener("click", listener);
    button.setAttribute("disabled", true);
    button.click();
    expect(targets).toEqual([]);

    button.removeAttribute("disabled");
    button.click();
    document.body.removeEventListener("click", listener);
    button.click();
    expect(targets).toEqual([document.body]);
  });

  it("bubbles requestSubmit with its submitter and preserves cancellation", () => {
    const document = new Document();
    const form = document.createElement("form");
    const submitter = document.createElement("button");
    submitter.setAttribute("type", "submit");
    form.appendChild(submitter);
    document.body.appendChild(form);

    const observed: Array<{ submitter: unknown; cancelled: boolean }> = [];
    form.addEventListener("submit", (event) => event.preventDefault());
    document.body.addEventListener("submit", (event) => {
      observed.push({ submitter: event.submitter, cancelled: event.defaultPrevented });
    });

    form.requestSubmit(submitter);
    form.requestSubmit();
    expect(observed).toHaveLength(2);
    expect(observed[0].submitter).toBe(submitter);
    expect(observed[0].cancelled).toBe(true);
    expect(observed[1].submitter).toBeNull();
    expect(observed[1].cancelled).toBe(true);
  });
});
