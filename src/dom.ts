/* Modified for independent distribution as NodeRuntime. */
/* eslint-disable @typescript-eslint/no-unsafe-function-type */

import { isString } from "toolroom";
import { queueMutation } from "./dom-observer";
import { createClassList, createInlineStyle } from "./dom-attributes";
import { Event, EventTarget, FocusEvent, MouseEvent } from "./dom-events";
export { Event, EventTarget, FocusEvent, KeyboardEvent, MouseEvent } from "./dom-events";

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";
const templateHosts = new WeakMap<Node, HTMLTemplateElement>();
const setDocumentFocus = Symbol("setDocumentFocus");
const clearDetachedFocus = Symbol("clearDetachedFocus");
const checkedAttributeChanged = Symbol("checkedAttributeChanged");
const uncheckRadioPeers = Symbol("uncheckRadioPeers");

export class DomAttribute {
  #value: string;

  readonly namespaceURI: string | null;
  readonly prefix: string | null;
  readonly localName: string;

  constructor(readonly name: string, value: string, public ownerElement: Node | null, options?: {
    namespaceURI: string | null;
    prefix: string | null;
    localName: string;
  }) {
    this.#value = value;
    this.namespaceURI = options?.namespaceURI ?? null;
    this.prefix = options?.prefix ?? null;
    this.localName = options?.localName ?? name;
  }

  get nodeName(): string {
    return this.name;
  }

  get value(): string {
    return this.#value;
  }

  set value(value: string) {
    const oldValue = this.#value;
    this.#value = String(value);
    if (this.ownerElement) {
      queueMutation({
        target: this.ownerElement, type: "attributes", attributeName: this.localName,
        attributeNamespace: this.namespaceURI, oldValue
      });
    }
  }

  get nodeValue(): string {
    return this.value;
  }

  set nodeValue(value: string) {
    this.value = value;
  }
}

export class SubmitEvent extends Event {
  submitter: Element | null;

  constructor(type: string, options: SubmitEventInit = {}) {
    super(type, options);
    this.submitter = (options.submitter as Element | null | undefined) ?? null;
  }
}

export class PopStateEvent extends Event {
  state: unknown;

  constructor(type: string, options: PopStateEventInit = {}) {
    super(type, options);
    this.state = options.state ?? null;
  }
}

export class Node extends EventTarget {
  childNodes: Node[] = [];
  baseURI: string = "";
  #document: Document | null;

  get ownerDocument(): Document | null {
    return this.#document;
  }

  get firstChild(): Node | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): Node | null {
    return this.childNodes.at(-1) ?? null;
  }

  get nextSibling(): Node | null {
    const siblings = this.parentNode?.childNodes;
    return siblings?.[(siblings.indexOf(this) ?? -1) + 1] ?? null;
  }

  get previousSibling(): Node | null {
    const siblings = this.parentNode?.childNodes;
    return siblings?.[siblings.indexOf(this) - 1] ?? null;
  }

  get nextElementSibling(): Element | null {
    for (let sibling = this.nextSibling; sibling; sibling = sibling.nextSibling) {
      if (sibling.nodeType === 1) {
        return sibling as Element;
      }
    }
    return null;
  }

  get isConnected(): boolean {
    let root: Node = this;
    while (root.parentNode) {
      root = root.parentNode;
    }
    return root.nodeType === 9;
  }

  tag_name!: string;
  protected override get eventParent(): EventTarget | null {
    return this.parentNode ?? (this instanceof Document ? this.defaultView : null);
  }

  _dispatchEvent(event: Event | globalThis.Event): boolean {
    return this.dispatchEvent(event);
  }

  get nodeName(): string {
    return this.tag_name;
  }
  set nodeName(name: string) {
    this.tag_name = name;
  }
  get tagName(): string {
    return this.tag_name;
  }
  set tagName(name: string) {
    this.tag_name = name;
  }

  node_type!: number;
  get nodeType(): number {
    return this.node_type;
  }
  set nodeType(type: number) {
    this.node_type = type;
  }

  node_value = "";
  attributes: DomAttribute[] = [];
  set textContent(text) {
    this.nodeValue = text;
  }
  get textContent() {
    return this.node_value;
  }
  set nodeValue(text) {
    const oldValue = this.node_value;
    this.node_value = String(text);
    if (this.nodeType === 3 || this.nodeType === 8) {
      queueMutation({ type: "characterData", target: this, oldValue });
    }
  }
  get nodeValue() {
    return this.node_value;
  }

  parent_node: Node | null = null;
  get parentNode() {
    return this.parent_node;
  }
  set parentNode(node) {
    this.parent_node = node;
  }

  get parentElement(): Element | null {
    return this.parentNode?.nodeType === 1 ? this.parentNode as Element : null;
  }

  set parentElement(node) {
    this.parentNode = node;
  }

  #dataset: Record<string | number, any> = {};

  get dataset() {
    return this.#dataset;
  }

  set dataset(value) {
    this.#dataset = value;
  }

  constructor(ownerDocument: Document | null = null) {
    super();
    this.#document = ownerDocument;
  }

  appendChild<T extends Node>(node: T): T {
    return this.insertBefore(node, null);
  }

  insertBefore<T extends Node>(node: T, child: Node | null): T {
    if (!(node instanceof Node)) {
      throw new TypeError("insertBefore requires a node");
    }
    this.insertNodes({ inputs: [node], before: child ?? null });
    return node;
  }

  replaceChild<T extends Node>(node: Node, child: T): T {
    if (!(node instanceof Node) || !(child instanceof Node)) {
      throw new TypeError("replaceChild requires two nodes");
    }
    this.insertNodes({ inputs: [node], before: child, replace: "child" });
    return child;
  }

  removeChild<T extends Node>(child: T): T {
    if (!(child instanceof Node)) {
      throw new TypeError("removeChild requires a node");
    }
    const index = this.childNodes.indexOf(child);
    if (index < 0) {
      throw new DOMException("The node is not a child", "NotFoundError");
    }
    this.#spliceChildren({ index, remove: 1 });
    return child;
  }

  before(...inputs: (Node | string)[]): void {
    if (this.parentNode) {
      this.parentNode.insertNodes({ inputs, before: this });
    }
  }

  replaceWith(...inputs: (Node | string)[]): void {
    if (this.parentNode) {
      this.parentNode.insertNodes({ inputs, before: this, replace: "child" });
    }
  }

  protected insertNodes({ inputs, before, replace }: {
    inputs: (Node | string)[];
    before: Node | null;
    replace?: "child" | "all";
  }): void {
    if (this.nodeType !== 1 && this.nodeType !== 9 && this.nodeType !== 11) {
      throw new DOMException("This node cannot contain children", "HierarchyRequestError");
    }
    if (before && before.parentNode !== this) {
      throw new DOMException("The reference node is not a child", "NotFoundError");
    }
    const owner = this instanceof Document ? this : this.ownerDocument;
    const leaf = inputs[0];
    if (this.parentNode && !before && !replace && inputs.length === 1 && (this.nodeType === 1 || this.nodeType === 11) &&
      leaf instanceof Node && leaf !== this && leaf.parentNode === null && leaf.ownerDocument === owner &&
      !(leaf instanceof DocumentFragment) && !(leaf instanceof HTMLTemplateElement) && !leaf.childNodes.length &&
      (leaf.nodeType === 1 || leaf.nodeType === 3 || leaf.nodeType === 8)) {
      this.#spliceChildren({ index: this.childNodes.length, remove: 0, add: [leaf] });
      return;
    }
    const ordered = new Set<Node>();
    const fragments = new Set<Node>();
    for (const input of inputs) {
      const node = input instanceof Node ? input : new Text(String(input), owner);
      if (node === this || node.childNodes.length > 0 || node instanceof HTMLTemplateElement) {
        // Template contents have a host for cycle checks, but no parent in the DOM tree.
        for (let ancestor: Node | null = this; ancestor; ancestor = ancestor.parentNode ?? templateHosts.get(ancestor) ?? null) {
          if (ancestor === node) {
            throw new DOMException("The insertion would create a cycle", "HierarchyRequestError");
          }
        }
      }
      if (node instanceof DocumentFragment) {
        if (!fragments.has(node)) {
          fragments.add(node);
          for (const child of node.childNodes) {
            if (!ordered.has(child)) {
              ordered.add(child);
            }
          }
        }
      } else {
        ordered.delete(node);
        ordered.add(node);
      }
    }

    const nodes = Array.from(ordered);
    for (const node of nodes) {
      if (node.nodeType !== 1 && node.nodeType !== 3 && node.nodeType !== 8 &&
        !(node.nodeType === 10 && this.nodeType === 9)) {
        throw new DOMException("This child type cannot be inserted here", "HierarchyRequestError");
      }
    }
    const replaced = replace === "child" && before && !ordered.has(before) ? before : null;
    let anchor = before;
    while (anchor && (ordered.has(anchor) || anchor === replaced)) {
      anchor = anchor.nextSibling;
    }

    if (this.nodeType === 9) {
      const remaining = replace === "all" ? [] : this.childNodes.filter((node) => node !== replaced && !ordered.has(node));
      const index = anchor ? remaining.indexOf(anchor) : remaining.length;
      const types = [...remaining.slice(0, index), ...nodes, ...remaining.slice(index)].map((node) => node.nodeType);
      if (types.includes(3) || types.indexOf(1) !== types.lastIndexOf(1) ||
        types.indexOf(10) !== types.lastIndexOf(10) || (types.includes(1) && types.indexOf(10) > types.indexOf(1))) {
        throw new DOMException("The insertion would violate the document structure", "HierarchyRequestError");
      }
    }

    for (const fragment of fragments) {
      fragment.#spliceChildren({ index: 0, remove: fragment.childNodes.length });
    }
    for (const node of nodes) {
      node.parentNode?.removeChild(node);
    }
    if (replace === "all") {
      this.#spliceChildren({ index: 0, remove: this.childNodes.length, add: nodes });
      return;
    }
    const index = replaced ? this.childNodes.indexOf(replaced) : anchor ? this.childNodes.indexOf(anchor) : this.childNodes.length;
    this.#spliceChildren({ index, remove: replaced ? 1 : 0, add: nodes });
  }

  #spliceChildren({ index, remove, add = [], preserveFocus = false }: {
    index: number; remove: number; add?: Node[]; preserveFocus?: boolean;
  }): void {
    if (remove === 0 && add.length === 0) {
      return;
    }
    const previousSibling = this.childNodes[index - 1] ?? null;
    const nextSibling = this.childNodes[index + remove] ?? null;
    const removedNodes = this.childNodes.splice(index, remove);
    for (const node of removedNodes) {
      node.parentNode = null;
    }
    // Use chunks so a large parser fragment does not exceed the JS argument limit.
    for (let offset = 0; offset < add.length; offset += 8192) {
      this.childNodes.splice(index + offset, 0, ...add.slice(offset, offset + 8192));
    }
    const owner = this instanceof Document ? this : this.ownerDocument;
    if (removedNodes.length && !preserveFocus) { owner?.[clearDetachedFocus](); }
    for (const node of add) {
      node.parentNode = this;
      if (node.ownerDocument !== owner) {
        const descendants = [node];
        while (descendants.length) {
          const descendant = descendants.pop()!;
          descendant.#document = owner;
          for (const child of descendant.childNodes) {
            descendants.push(child);
          }
        }
      }
    }
    // All nodes are attached now. Start with the last inserted radio so it wins over earlier peers in the batch.
    for (let position = add.length - 1; position >= 0; position--) {
      const node = add[position];
      if (!(node instanceof Element)) { continue; }
      if (node.childNodes.length) {
        for (const element of descendantElements(node).reverse()) { element[uncheckRadioPeers](); }
      }
      node[uncheckRadioPeers]();
    }
    queueMutation({ type: "childList", target: this, addedNodes: add, removedNodes, previousSibling, nextSibling });
  }

  protected replaceChildrenWithText(text: string): void {
    this.#spliceChildren({
      index: 0,
      remove: this.childNodes.length,
      add: text ? [new Text(text, this.ownerDocument)] : [],
    });
  }

  protected moveChild({ node, before }: { node: Node; before: Node | null }): void {
    const oldParent = node.parentNode!;
    oldParent.#spliceChildren({ index: oldParent.childNodes.indexOf(node), remove: 1, preserveFocus: true });
    this.#spliceChildren({ index: before ? this.childNodes.indexOf(before) : this.childNodes.length, remove: 0, add: [node] });
  }

  remove(): Node {
    return this.parentNode ? this.parentNode.removeChild(this) : this;
  }

  cloneNode(deep?: boolean | undefined): Node {
    return copyNode({ source: this, deep });
  }

  setAttribute(name: string, value: any) {
    const attribute = this.attributes.find((attr) => attr.name === name);
    if (attribute) {
      attribute.value = String(value);
      return;
    }
    this.#appendAttribute(new DomAttribute(name, String(value), this));
  }

  getAttribute(name: string): string | null {
    for (let i = 0, l = this.attributes.length; i < l; i++) {
      if (this.attributes[i].nodeName === name) {
        return String(this.attributes[i].nodeValue);
      }
    }
    return null;
  }

  hasAttribute(name: string): boolean {
    for (let index = 0; index < this.attributes.length; index++) {
      if (this.attributes[index].nodeName === name) {
        return true;
      }
    }
    return false;
  }

  removeAttribute(name: string) {
    this.#removeAttribute(this.attributes.findIndex((attribute) => attribute.name === name));
  }

  getAttributeNS(namespace: string | null, localName: string): string | null {
    return this.#findAttributeNS(namespace, localName)?.value ?? null;
  }

  hasAttributeNS(namespace: string | null, localName: string): boolean {
    return this.#findAttributeNS(namespace, localName) !== void 0;
  }

  setAttributeNS(namespace: string | null, qualifiedName: string, value: string): void {
    const namespaceURI = namespace === null || namespace === "" ? null : String(namespace);
    const name = String(qualifiedName);
    const parts = name.split(":");
    if (parts.length > 2 || !parts.every((part) => xmlLocalName.test(part))) {
      throw new DOMException("The attribute name is not a valid qualified name", "InvalidCharacterError");
    }
    const prefix = parts.length === 2 ? parts[0] : null;
    const localName = parts[parts.length - 1];
    if ((prefix !== null && namespaceURI === null) || (prefix === "xml" && namespaceURI !== XML_NAMESPACE) ||
        ((prefix === "xmlns" || name === "xmlns") !== (namespaceURI === XMLNS_NAMESPACE))) {
      throw new DOMException("The attribute prefix does not match its namespace", "NamespaceError");
    }
    const attribute = this.#findAttributeNS(namespaceURI, localName);
    if (attribute) {
      attribute.value = value;
    } else {
      this.#appendAttribute(new DomAttribute(name, String(value), this, { namespaceURI, prefix, localName }));
    }
  }

  removeAttributeNS(namespace: string | null, localName: string): void {
    const namespaceURI = namespace === null || namespace === "" ? null : String(namespace);
    this.#removeAttribute(this.attributes.findIndex(
      (attribute) => attribute.namespaceURI === namespaceURI && attribute.localName === String(localName)
    ));
  }

  #findAttributeNS(namespace: string | null, localName: string): DomAttribute | undefined {
    const namespaceURI = namespace === null || namespace === "" ? null : String(namespace);
    const name = String(localName);
    return this.attributes.find((attribute) => attribute.namespaceURI === namespaceURI && attribute.localName === name);
  }

  #appendAttribute(attribute: DomAttribute): void {
    this.attributes.push(attribute);
    this.#attributePresenceChanged(attribute);
    queueMutation({
      type: "attributes", target: this, attributeName: attribute.localName, attributeNamespace: attribute.namespaceURI
    });
  }

  #attributePresenceChanged(attribute: DomAttribute): void {
    if (attribute.namespaceURI === null && attribute.localName === "checked" && this instanceof Element) {
      this[checkedAttributeChanged]();
    }
  }

  #removeAttribute(index: number): void {
    if (index >= 0) {
      const [attribute] = this.attributes.splice(index, 1);
      attribute.ownerElement = null;
      this.#attributePresenceChanged(attribute);
      queueMutation({
        type: "attributes", target: this, attributeName: attribute.localName,
        attributeNamespace: attribute.namespaceURI, oldValue: attribute.value
      });
    }
  }

  // Not implemented
  // compareDocumentPosition(other: Node): number {
  //   throw new Error("Method not implemented.");
  // }
  // contains(other: Node | null): boolean {
  //   throw new Error("Method not implemented.");
  // }
  // getRootNode(options?: GetRootNodeOptions | undefined): Node {
  //   throw new Error("Method not implemented.");
  // }
  // hasChildNodes(): boolean {
  //   throw new Error("Method not implemented.");
  // }
  // isDefaultNamespace(namespace: string | null): boolean {
  //   throw new Error("Method not implemented.");
  // }
  // isEqualNode(otherNode: Node | null): boolean {
  //   throw new Error("Method not implemented.");
  // }
  // isSameNode(otherNode: Node | null): boolean {
  //   throw new Error("Method not implemented.");
  // }
  // lookupNamespaceURI(prefix: string | null): string | null {
  //   throw new Error("Method not implemented.");
  // }
  // lookupPrefix(namespace: string | null): string | null {
  //   throw new Error("Method not implemented.");
  // }
  // normalize(): void {
  //   throw new Error("Method not implemented.");
  // }
  // ATTRIBUTE_NODE!: number;
  // CDATA_SECTION_NODE!: number;
  // COMMENT_NODE!: number;
  // DOCUMENT_FRAGMENT_NODE!: number;
  // DOCUMENT_NODE!: number;
  // DOCUMENT_POSITION_CONTAINED_BY!: number;
  // DOCUMENT_POSITION_CONTAINS!: number;
  // DOCUMENT_POSITION_DISCONNECTED!: number;
  // DOCUMENT_POSITION_FOLLOWING!: number;
  // DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC!: number;
  // DOCUMENT_POSITION_PRECEDING!: number;
  // DOCUMENT_TYPE_NODE!: number;
  // ELEMENT_NODE!: number;
  // ENTITY_NODE!: number;
  // ENTITY_REFERENCE_NODE!: number;
  // NOTATION_NODE!: number;
  // PROCESSING_INSTRUCTION_NODE!: number;
  // TEXT_NODE!: number;
}

export class CharacterData extends Node {
  get data(): string {
    return this.nodeValue;
  }

  set data(value: string) {
    this.nodeValue = value;
  }
}

export class Text extends CharacterData {
  constructor(text: unknown, ownerDocument: Document | null = null) {
    super(ownerDocument);
    this.nodeType = 3;
    this.nodeName = "#text";
    this.node_value = String(text);
  }
}

export class Comment extends CharacterData {
  constructor(text: unknown, ownerDocument: Document | null = null) {
    super(ownerDocument);
    this.nodeType = 8;
    this.nodeName = "#comment";
    this.node_value = String(text);
  }
}

interface ElementChildren extends Iterable<Element> {
  readonly length: number;
  readonly [index: number]: Element | undefined;
  item(index: number): Element | null;
}

export class Element extends Node {
  localName = "";
  namespaceURI: string | null = HTML_NAMESPACE;
  #children?: ElementChildren;

  get firstElementChild(): Element | null {
    return (this.childNodes.find((node) => node.nodeType === 1) as Element | undefined) ?? null;
  }

  get children(): ElementChildren {
    if (this.#children) {
      return this.#children;
    }
    const at = (index: number): Element | null => {
      for (const node of this.childNodes) {
        if (node.nodeType === 1 && index-- === 0) {
          return node as Element;
        }
      }
      return null;
    };
    const root = this;
    return this.#children = new Proxy({
      item: at,
      get length() {
        return root.childNodes.reduce((count, node) => count + Number(node.nodeType === 1), 0);
      },
      *[Symbol.iterator]() {
        for (const node of root.childNodes) {
          if (node.nodeType === 1) {
            yield node as Element;
          }
        }
      },
    }, {
      get: (target, key, receiver) => {
        if (typeof key === "string" && /^(0|[1-9]\d*)$/.test(key)) {
          return at(Number(key)) ?? void 0;
        }
        return Reflect.get(target, key, receiver);
      },
    });
  }

  append(...inputs: (Node | string)[]): void {
    this.insertNodes({ inputs, before: null });
  }

  #value?: string;
  #checked?: boolean;
  #dirtyChecked = false;
  #selected?: boolean;
  #explicitSelection = false;
  #selectionStart = 0;
  #selectionEnd = 0;
  #selectionDirection: "forward" | "backward" | "none" = "none";

  constructor(ownerDocument: Document | null = null) {
    super(ownerDocument);
    this.nodeType = 1;
    this.attributes = [];
    this.childNodes = [];
  }

  // eslint-disable-next-line sonarjs/cognitive-complexity
  moveBefore(node: Node, child: Node | null): void {
    if (arguments.length < 2 || !(node instanceof Node) || (child != null && !(child instanceof Node))) {
      throw new TypeError("moveBefore requires a node and a reference node or null.");
    }

    const oldParent = node.parentNode;
    const oldIndex = oldParent?.childNodes.indexOf(node) ?? -1;
    if (!oldParent || oldIndex < 0) {
      throw new DOMException("The node to move must already have a parent.", "HierarchyRequestError");
    }

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    let root: Node = this;
    for (;;) {
      if (root === node) {
        throw new DOMException("The move would create a cycle.", "HierarchyRequestError");
      }
      if (!root.parentNode) {
        break;
      }
      root = root.parentNode;
    }
    let oldRoot = oldParent;
    while (oldRoot.parentNode) {
      oldRoot = oldRoot.parentNode;
    }
    if (root !== oldRoot) {
      throw new DOMException("The node and destination must share a root.", "HierarchyRequestError");
    }

    const before = child === node ? (oldParent.childNodes[oldIndex + 1] ?? null) : (child ?? null);
    const index = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    if (before && (before.parentNode !== this || index < 0)) {
      throw new DOMException("The reference node is not a child of the destination.", "NotFoundError");
    }

    const type = node.nodeType;
    if (type !== 1 && type !== 3 && type !== 4 && type !== 7 && type !== 8) {
      throw new DOMException("Only elements and character data can be moved.", "HierarchyRequestError");
    }
    if (
      this.nodeType === 9 &&
      (type === 3 ||
        type === 4 ||
        (type === 1 && this.childNodes.some((item, i) => item.nodeType === 1 || (item.nodeType === 10 && i >= index))))
    ) {
      throw new DOMException("The move would violate the document structure.", "HierarchyRequestError");
    }

    this.moveChild({ node, before });
  }

  get value(): string {
    if (this.localName === "select") { return this.selectedOptions[0]?.value ?? ""; }
    if (this.localName === "option") {
      return this.getAttribute("value") ?? this.textContent.replace(/[\t\n\f\r ]+/g, " ").trim();
    }
    if (this.localName === "input" && (this.type === "checkbox" || this.type === "radio")) {
      return this.getAttribute("value") ?? "on";
    }
    return this.#value ?? this.defaultValue;
  }

  set value(val: string) {
    const value = String(val);
    if (this.localName === "select") {
      this.selectedIndex = this.options.findIndex((option) => option.value === value);
    } else if (this.localName === "textarea" || (this.localName === "input" && this.type !== "checkbox" && this.type !== "radio")) {
      const previous = this.value;
      this.#value = this.localName === "textarea" ? value.replace(/\r\n?/g, "\n") : value.replace(/[\r\n]/g, "");
      if (this.#value !== previous && this.#supportsSelection) {
        this.#selectionStart = this.#selectionEnd = this.#value.length;
        this.#selectionDirection = "none";
      }
    } else if (!value && this.localName !== "option" && this.localName !== "input") {
      this.removeAttribute("value");
    } else {
      this.setAttribute("value", value);
    }
  }

  get defaultValue(): string {
    return this.localName === "textarea" ? this.textContent : this.getAttribute("value") ?? "";
  }

  set defaultValue(value: string) {
    if (this.localName === "textarea") { this.textContent = String(value); }
    else { this.setAttribute("value", String(value)); }
  }

  get type(): string {
    const value = this.getAttribute("type")?.toLowerCase();
    if (this.localName === "select") { return this.multiple ? "select-multiple" : "select-one"; }
    if (this.localName === "textarea") { return "textarea"; }
    if (this.localName === "button") { return value === "reset" || value === "button" ? value : "submit"; }
    if (this.localName === "input") { return value && inputTypes.has(value) ? value : "text"; }
    return value ?? "";
  }
  set type(value: string) { this.setAttribute("type", String(value)); }
  get name(): string { return this.getAttribute("name") ?? ""; }
  set name(value: string) { this.setAttribute("name", String(value)); }
  get disabled(): boolean { return this.hasAttribute("disabled"); }
  set disabled(value: boolean) { this.#reflectBoolean({ name: "disabled", value }); }
  get multiple(): boolean { return this.hasAttribute("multiple"); }
  set multiple(value: boolean) { this.#reflectBoolean({ name: "multiple", value }); }
  get defaultChecked(): boolean { return this.hasAttributeNS(null, "checked"); }
  set defaultChecked(value: boolean) {
    if (value) { this.setAttributeNS(null, "checked", ""); }
    else { this.removeAttributeNS(null, "checked"); }
  }
  get checked(): boolean { return this.#checked ?? this.defaultChecked; }

  set checked(value: boolean) {
    this.#dirtyChecked = true;
    this.#checked = Boolean(value);
    this[uncheckRadioPeers]();
  }

  [checkedAttributeChanged](): void {
    if (this.localName === "input" && !this.#dirtyChecked) {
      this.#checked = void 0;
      this[uncheckRadioPeers]();
    }
  }

  [uncheckRadioPeers](): void {
    if (this.localName !== "input" || !this.checked) { return; }
    for (const radio of this.#radioGroup()) {
      if (radio !== this) { radio.#checked = false; }
    }
  }

  #reflectBoolean({ name, value }: { name: string; value: boolean }): void {
    if (value) { this.setAttribute(name, ""); }
    else { this.removeAttribute(name); }
  }

  get form(): HTMLFormElement | null {
    if (this.hasAttribute("form")) {
      const explicit = this.ownerDocument?.getElementById(this.getAttribute("form")!);
      return explicit instanceof HTMLFormElement ? explicit : null;
    }
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node instanceof HTMLFormElement) { return node; }
    }
    return null;
  }

  #radioGroup(): Element[] {
    if (this.localName !== "input" || this.type !== "radio" || !this.name) { return [this]; }
    let root: Node = this;
    while (root.parentNode) { root = root.parentNode; }
    const form = this.form;
    const name = this.name;
    return [this, ...descendantElements(root).filter((node) => node !== this && node.localName === "input" &&
      node.type === "radio" && node.name === name && node.form === form)];
  }

  get defaultSelected(): boolean { return this.hasAttribute("selected"); }
  set defaultSelected(value: boolean) { this.#reflectBoolean({ name: "selected", value }); }

  #selectOwner(): Element | null {
    for (let node = this.parentElement; node; node = node.parentElement) {
      if (node.localName === "select") { return node; }
      if (node.localName !== "optgroup") { break; }
    }
    return null;
  }

  get selected(): boolean {
    const select = this.#selectOwner();
    return select ? select.selectedOptions.includes(this) : this.#selected ?? this.defaultSelected;
  }
  set selected(value: boolean) {
    const select = this.#selectOwner();
    if (value && select && !select.multiple) { select.selectedIndex = select.options.indexOf(this); }
    else { this.#selected = Boolean(value); }
  }

  get options(): Element[] {
    const options: Element[] = [];
    for (const child of this.children) {
      if (child.localName === "option") { options.push(child); }
      if (child.localName === "optgroup") {
        for (const option of child.children) { if (option.localName === "option") { options.push(option); } }
      }
    }
    return options;
  }
  get selectedOptions(): Element[] {
    const options = this.options;
    const selected = options.filter((option) => option.#selected ?? option.defaultSelected);
    if (this.multiple) { return selected; }
    const last = selected.at(-1);
    if (last) { return [last]; }
    if (this.#explicitSelection || Number(this.getAttribute("size")) > 1) { return []; }
    const first = options.find((option) => !option.disabled && !(option.parentElement?.localName === "optgroup" && option.parentElement.disabled));
    return first ? [first] : [];
  }
  get selectedIndex(): number {
    const selected = this.selectedOptions[0];
    return selected ? this.options.indexOf(selected) : -1;
  }
  set selectedIndex(value: number) {
    const index = Number(value) >> 0;
    const options = this.options;
    this.#explicitSelection = index < 0 || index >= options.length;
    for (const [position, option] of options.entries()) { option.#selected = position === index; }
  }

  get #supportsSelection(): boolean {
    return this.localName === "textarea" || (this.localName === "input" && textSelectionTypes.has(this.type));
  }
  get selectionStart(): number | null { return this.#supportsSelection ? Math.min(this.#selectionStart, this.value.length) : null; }
  set selectionStart(value: number | null) { this.setSelectionRange(value ?? 0, Math.max(value ?? 0, this.selectionEnd ?? 0), this.selectionDirection); }
  get selectionEnd(): number | null { return this.#supportsSelection ? Math.min(this.#selectionEnd, this.value.length) : null; }
  set selectionEnd(value: number | null) { this.setSelectionRange(this.selectionStart ?? 0, value ?? 0, this.selectionDirection); }
  get selectionDirection(): "forward" | "backward" | "none" | null { return this.#supportsSelection ? this.#selectionDirection : null; }
  set selectionDirection(value: string | null) { this.setSelectionRange(this.selectionStart ?? 0, this.selectionEnd ?? 0, value); }

  setSelectionRange(start: number, end: number, direction?: string | null): void {
    if (!this.#supportsSelection) { throw new DOMException("This control does not support text selection", "InvalidStateError"); }
    const length = this.value.length;
    const nextEnd = Math.min(end >>> 0, length);
    const nextStart = Math.min(start >>> 0, nextEnd);
    const nextDirection = direction === "forward" || direction === "backward" ? direction : "none";
    if (nextStart !== this.#selectionStart || nextEnd !== this.#selectionEnd || nextDirection !== this.#selectionDirection) {
      this.#selectionStart = nextStart;
      this.#selectionEnd = nextEnd;
      this.#selectionDirection = nextDirection;
      queueMicrotask(() => this.dispatchEvent(new Event("select", { bubbles: true })));
    }
  }

  select(): void { if (this.#supportsSelection) { this.setSelectionRange(0, this.value.length); } }

  focus(_options?: FocusOptions): void {
    if (!this.isConnected || this.#disabledControl || (this.localName === "input" && this.type === "hidden")) { return; }
    if (!focusableTags.has(this.localName) && !this.hasAttribute("tabindex") && !this.hasAttribute("contenteditable") &&
      !(this.localName === "a" && this.hasAttribute("href"))) { return; }
    this.ownerDocument?.[setDocumentFocus](this);
  }
  blur(): void {
    if (this.ownerDocument?.activeElement === this) { this.ownerDocument[setDocumentFocus](null); }
  }

  get #disabledControl(): boolean {
    if (!disableableTags.has(this.localName)) { return false; }
    if (this.disabled) { return true; }
    for (let parent = this.parentElement; parent; parent = parent.parentElement) {
      if (parent.localName !== "fieldset" || !parent.disabled) { continue; }
      const legend = [...parent.children].find((element) => element.localName === "legend");
      if (!legend || !descendantElements(legend).includes(this)) { return true; }
    }
    return false;
  }

  protected resetControl(control: Element): void {
    control.#value = control.#checked = control.#selected = void 0;
    control.#dirtyChecked = false;
    control[uncheckRadioPeers]();
    control.#explicitSelection = false;
    control.#selectionStart = control.#selectionEnd = 0;
    control.#selectionDirection = "none";
    if (control.localName === "select") {
      for (const option of control.options) { option.#selected = void 0; }
    }
  }

  #style?: ReturnType<typeof createInlineStyle>;

  get style(): ReturnType<typeof createInlineStyle> {
    return this.#style ??= createInlineStyle(this);
  }

  set style(value: string) {
    if (!isString(value)) {
      throw new TypeError("Cannot set style");
    }
    this.style.cssText = value;
  }

  get className(): string {
    return this.getAttribute("class") || "";
  }

  set className(value: string | boolean) {
    if (value == null || value === false) {
      this.removeAttribute("class");
    } else {
      this.setAttribute("class", String(value));
    }
  }

  #classList?: ReturnType<typeof createClassList>;

  get classList() {
    return this.#classList ??= createClassList(this);
  }

  get id(): string {
    return this.getAttribute("id") || "";
  }

  set id(value: string | boolean) {
    if (value == null || value === false) {
      this.removeAttribute("id");
    } else {
      this.setAttribute("id", String(value));
    }
  }

  set textContent(text) {
    if (this.nodeType !== 9) {
      this.nodeValue = text == null ? "" : String(text);
      this.replaceChildrenWithText(this.nodeValue);
    }
  }
  get textContent() {
    let text = "";
    for (const child of this.childNodes) {
      if (child.nodeType === 1 || child.nodeType === 3) {
        text += child.textContent;
      }
    }
    return text;
  }

  set innerText(text) {
    this.nodeValue = String(text);
  }

  get innerText() {
    return this.nodeValue;
  }

  get innerHTML() {
    let str = "";
    for (let i = 0, l = this.childNodes.length; i < l; i++) {
      // console.log("domToHtml", this.childNodes[i], domToHtml(this.childNodes[i] as Element));
      str += domToHtml(this.childNodes[i]);
    }
    return str;
  }

  set innerHTML(html) {
    const inputs = html.length === 0 ? [] : [htmlToDom(html)];
    if (this.nodeType === 9) {
      this.insertNodes({ inputs, before: null });
    } else {
      this.insertNodes({ inputs, before: null, replace: "all" });
      this.nodeValue = "";
    }
  }

  /** Replaces the children with trusted or already sanitized HTML. Does not sanitize. */
  setHTML(html: string): void {
    // TODO: Implement HTML sanitization separately from the innerHTML setter.
    this.innerHTML = html;
  }

  get outerHTML(): string {
    return domToHtml(this);
  }

  querySelector(selector: string): Element | null {
    return querySelectorWithin(this, selector, 1)[0] ?? null;
  }

  querySelectorAll(selector: string): Element[] {
    return querySelectorWithin(this, selector);
  }

  #clicking = false;
  click(): void {
    if (this.#disabledControl || this.#clicking) { return; }
    this.#clicking = true;
    try {
      this.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    } finally {
      this.#clicking = false;
    }
  }

  protected override prepareClickActivation(): ((canceled: boolean) => void) | null {
    const tag = this.localName;
    if (this.namespaceURI !== HTML_NAMESPACE || (tag !== "input" && tag !== "button")) { return null; }
    const type = this.type;
    const radio = tag === "input" && type === "radio";
    const checkbox = tag === "input" && type === "checkbox";
    const previous = checkbox || radio ? this.#radioGroup().map((node) => ({
      node, checked: node.checked, storedChecked: node.#checked, dirtyChecked: node.#dirtyChecked
    })) : [];
    const changed = checkbox || (radio && !this.checked);
    if (changed) { this.checked = !this.checked; }

    return (canceled) => {
      if (canceled) {
        for (const { node, checked, storedChecked, dirtyChecked } of previous) {
          // A click listener can change the default that an unset #checked would read.
          node.#checked = radio || node.defaultChecked !== checked ? checked : storedChecked;
          node.#dirtyChecked = dirtyChecked;
        }
        return;
      }
      const currentType = this.type;
      if (tag === "input" && (currentType === "checkbox" || currentType === "radio")) {
        if (changed && this.isConnected) {
          this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
          this.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return;
      }
      if (this.#disabledControl) { return; }
      if (currentType === "reset") { this.form?.reset(); }
      if ((currentType === "submit" || currentType === "image") && this.isConnected) {
        this.form?.requestSubmit(this);
      }
    };
  }
}

const inputTypes = new Set("button checkbox color date datetime-local email file hidden image month number password radio range reset search submit tel text time url week".split(" "));
const textSelectionTypes = new Set(["text", "search", "tel", "url", "password"]);
const disableableTags = new Set(["button", "fieldset", "input", "select", "textarea", "optgroup", "option"]);
const focusableTags = new Set(["body", "button", "input", "textarea", "select", "iframe", "summary"]);

function descendantElements(root: Node): Element[] {
  const elements: Element[] = [];
  const pending = [...root.childNodes].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (node.nodeType === 1 && node instanceof Element) { elements.push(node); }
    for (let index = node.childNodes.length - 1; index >= 0; index--) { pending.push(node.childNodes[index]); }
  }
  return elements;
}

export class HTMLFormElement extends Element {
  get elements(): Element[] {
    const root = this.isConnected ? this.ownerDocument ?? this : this;
    return descendantElements(root).filter((element) =>
      formControlTags.has(element.localName) && element.form === this
    );
  }

  reset(): void {
    if (this.dispatchEvent(new Event("reset", { bubbles: true, cancelable: true }))) {
      for (const control of this.elements) { this.resetControl(control); }
    }
  }

  requestSubmit(submitter: Element | null = null): void {
    this.dispatchEvent(
      new SubmitEvent("submit", {
        bubbles: true,
        cancelable: true,
        submitter: submitter as unknown as HTMLElement | null
      })
    );
  }
}

const formControlTags = new Set(["button", "fieldset", "input", "output", "select", "textarea"]);

class LocalFrameWindow extends EventTarget {
  readonly window = this;
  readonly document = new Document(this);
  readonly HTMLIFrameElement = HTMLIFrameElement;

  constructor(readonly frameElement: HTMLIFrameElement) { super(); }
}

export class HTMLIFrameElement extends Element {
  #window?: LocalFrameWindow;

  get contentWindow(): LocalFrameWindow | null {
    return this.isConnected ? this.#window ??= new LocalFrameWindow(this) : null;
  }

  get contentDocument(): Document | null { return this.contentWindow?.document ?? null; }
}

export class DocumentFragment extends Element {
  constructor(ownerDocument: Document | null = null) {
    super(ownerDocument);
    this.nodeType = 11;
    this.nodeName = "#document-fragment";
  }
}

export class HTMLTemplateElement extends Element {
  readonly #content: DocumentFragment;

  constructor(ownerDocument: Document | null) {
    super(ownerDocument);
    this.#content = new DocumentFragment(ownerDocument);
    templateHosts.set(this.#content, this);
  }

  get content(): DocumentFragment {
    return this.#content;
  }

  override get innerHTML(): string {
    return this.content.innerHTML;
  }

  override set innerHTML(html: string) {
    this.content.innerHTML = html;
  }
}

export class SVGElement extends Element {
  override namespaceURI = SVG_NAMESPACE;
}

function createElementForName({ name, namespaceURI, ownerDocument }: {
  name: string;
  namespaceURI: string | null;
  ownerDocument: Document | null;
}): Element {
  if (namespaceURI === SVG_NAMESPACE) {
    return new SVGElement(ownerDocument);
  }
  if (namespaceURI === HTML_NAMESPACE) {
    if (name === "form") {
      return new HTMLFormElement(ownerDocument);
    }
    if (name === "template") {
      return new HTMLTemplateElement(ownerDocument);
    }
    if (name === "iframe") {
      return new HTMLIFrameElement(ownerDocument);
    }
  }
  return new Element(ownerDocument);
}

export class DocumentType extends Node {
  readonly name = "html";

  constructor(ownerDocument: Document) {
    super(ownerDocument);
    this.nodeType = 10;
    this.nodeName = this.name;
  }
}

export const detachDocument = Symbol("detachDocument");

export class Document extends Element {
  #defaultView: EventTarget | null;
  #focused: Element | null = null;
  #focusRevision = 0;

  constructor(defaultView: EventTarget | null = null) {
    super();
    this.#defaultView = defaultView;
    this.nodeType = 9;
    this.nodeName = "#document";
    const root = this.createElement("html");
    root.appendChild(this.createElement("head"));
    root.appendChild(this.createElement("body"));
    this.appendChild(root);
  }

  get defaultView(): EventTarget | null {
    return this.#defaultView;
  }

  [detachDocument](): void {
    this.#defaultView = null;
    this.location = void 0;
  }

  get activeElement(): Element | null {
    return this.#focused?.isConnected && this.#focused.ownerDocument === this
      ? this.#focused : this.body ?? this.documentElement;
  }

  [clearDetachedFocus](): void {
    if (this.#focused && !this.#focused.isConnected) {
      this.#focused = null;
      this.#focusRevision++;
    }
  }

  [setDocumentFocus](target: Element | null): void {
    const previous = this.#focused?.isConnected && this.#focused.ownerDocument === this ? this.#focused : null;
    if (previous === target) { return; }
    if (target && this.defaultView instanceof LocalFrameWindow) {
      if (!this.defaultView.frameElement.isConnected) { return; }
      this.defaultView.frameElement.focus();
    }
    const revision = ++this.#focusRevision;
    this.#focused = null;
    if (previous) {
      if (previous instanceof HTMLIFrameElement) { previous.contentDocument?.[setDocumentFocus](null); }
      previous.dispatchEvent(new FocusEvent("blur", { relatedTarget: target }));
      previous.dispatchEvent(new FocusEvent("focusout", { relatedTarget: target, bubbles: true }));
    }
    if (this.#focusRevision !== revision || !target?.isConnected || target.ownerDocument !== this) { return; }
    this.#focused = target;
    target.dispatchEvent(new FocusEvent("focus", { relatedTarget: previous }));
    if (this.#focusRevision === revision) {
      target.dispatchEvent(new FocusEvent("focusin", { relatedTarget: previous, bubbles: true }));
    }
  }

  get documentElement(): Element | null {
    return this.firstElementChild;
  }

  get head(): Element | null {
    return this.#findDocumentSection("head");
  }

  get body(): Element | null {
    return this.#findDocumentSection("body");
  }

  #findDocumentSection(name: "head" | "body"): Element | null {
    const root = this.documentElement;
    if (root?.namespaceURI !== HTML_NAMESPACE || root.localName !== "html") {
      return null;
    }
    return root.childNodes.find(
      (node): node is Element => node instanceof Element && node.namespaceURI === HTML_NAMESPACE && node.localName === name
    ) ?? null;
  }

  location?: Location;

  get doctype(): DocumentType | null {
    return (this.childNodes.find((node) => node.nodeType === 10) as DocumentType | undefined) ?? null;
  }

  readonly implementation = {
    createHTMLDocument(title?: string): Document {
      const document = new Document();
      document.insertBefore(new DocumentType(document), document.documentElement);
      if (title !== void 0) {
        const element = document.createElement("title");
        element.textContent = String(title);
        document.head!.appendChild(element);
      }
      return document;
    },
  };

  getElementById(id: string): Element | null {
    const stack = Array.from(this.childNodes).reverse();
    while (stack.length > 0) {
      const node = stack.pop() as Node;
      if (!(node instanceof Element)) {
        continue;
      }
      if (node.getAttribute("id") === id) {
        return node;
      }
      for (let index = node.childNodes.length - 1; index >= 0; index--) {
        stack.push(node.childNodes[index]);
      }
    }
    return null;
  }

  createDocumentFragment(): DocumentFragment {
    return new DocumentFragment(this);
  }

  importNode(node: Node, deep = false): Node {
    if (!(node instanceof Node)) {
      throw new TypeError("The node must be a NodeRuntime node");
    }
    if (node instanceof Document) {
      throw new DOMException("A document cannot be imported", "NotSupportedError");
    }
    return copyNode({ source: node, deep, destination: this });
  }

  createElement(type: "form"): HTMLFormElement;
  createElement(type: "iframe"): HTMLIFrameElement;
  createElement(type: "template"): HTMLTemplateElement;
  createElement(type: string): Element;
  createElement(type: string): Element {
    const name = type.replace(/[A-Z]/g, (char) => char.toLowerCase());
    const element = createElementForName({ name, namespaceURI: HTML_NAMESPACE, ownerDocument: this });
    element.localName = name;
    element.nodeName = name.replace(/[a-z]/g, (char) => char.toUpperCase());
    return element;
  }

  createElementNS(ns: typeof HTML_NAMESPACE, type: "template"): HTMLTemplateElement;
  createElementNS(ns: typeof HTML_NAMESPACE, type: "iframe"): HTMLIFrameElement;
  createElementNS(ns: string | null, type: string): Element;
  createElementNS(ns: string | null, type: string): Element {
    const name = type.slice(type.indexOf(":") + 1);
    const element = createElementForName({ name, namespaceURI: ns, ownerDocument: this });
    element.localName = name;
    element.namespaceURI = ns || null;
    element.nodeName = ns === HTML_NAMESPACE ? type.replace(/[a-z]/g, (char) => char.toUpperCase()) : type;
    return element;
  }

  createTextNode(text: any) {
    return new Text(text, this);
  }

  createComment(data: string): Comment {
    return new Comment(data, this);
  }
}

function copyNode({ source, deep, destination }: { source: Node; deep?: boolean; destination?: Document }): Node {
  const owner = destination ?? source.ownerDocument;
  if (source.nodeType === 3) {
    return new Text(source.nodeValue, owner);
  }
  if (source.nodeType === 8) {
    return new Comment(source.nodeValue, owner);
  }
  if (destination && source instanceof DocumentType) {
    return new DocumentType(destination);
  }

  let copy: Node;
  if (source.nodeType === 11) {
    copy = new DocumentFragment(owner);
  } else if (source.nodeType === 1) {
    const element = source as Element;
    const ElementClass = source instanceof HTMLIFrameElement ? HTMLIFrameElement : source instanceof HTMLTemplateElement
      ? HTMLTemplateElement
      : source instanceof HTMLFormElement ? HTMLFormElement : source instanceof SVGElement ? SVGElement : Element;
    const clone = new ElementClass(owner);
    clone.nodeName = source.nodeName;
    clone.namespaceURI = element.namespaceURI;
    clone.localName = element.localName;
    for (const attribute of source.attributes) {
      clone.attributes.push(new DomAttribute(attribute.name, attribute.value, clone, attribute));
    }
    for (const key in source.dataset) {
      clone.dataset[key] = source.dataset[key];
    }
    copy = clone;
  } else {
    const clone = new Node(owner);
    clone.nodeType = source.nodeType;
    clone.nodeName = source.nodeName;
    return clone;
  }

  if (deep) {
    for (const child of source.childNodes) {
      copy.appendChild(destination ? copyNode({ source: child, deep: true, destination }) : child.cloneNode(true));
    }
    if (source instanceof HTMLTemplateElement && copy instanceof HTMLTemplateElement) {
      const content = destination
        ? copyNode({ source: source.content, deep: true, destination })
        : source.content.cloneNode(true);
      copy.content.appendChild(content);
    }
  }
  return copy;
}

// XML NameStartChar and NameChar, without the colon reserved for the namespace separator.
const xmlNameStart = "A-Z_a-z\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u02ff\\u0370-\\u037d\\u037f-\\u1fff\\u200c-\\u200d\\u2070-\\u218f\\u2c00-\\u2fef\\u3001-\\ud7ff\\uf900-\\ufdcf\\ufdf0-\\ufffd\\u{10000}-\\u{effff}";
const xmlLocalName = new RegExp(`^[${xmlNameStart}][${xmlNameStart}0-9.\\-\\u00b7\\u0300-\\u036f\\u203f-\\u2040]*$`, "u");

type SimpleSelector = {
  tag: string | null;
  id: string | null;
  className: string | null;
  attribute: string | null;
  attributeValue: string | null;
};

function parseSimpleSelector(selector: string): SimpleSelector {
  const match = selector.match(
    // eslint-disable-next-line sonarjs/regex-complexity
    /^(?:([A-Za-z][A-Za-z0-9-]*))?(?:(#[A-Za-z_][A-Za-z0-9_-]*)|(\.[A-Za-z_][A-Za-z0-9_-]*)|\[([A-Za-z_][A-Za-z0-9_-]*)(?:="([^"]*)")?\])?$/
  );
  if (!match || (!match[1] && !match[2] && !match[3] && !match[4])) {
    throw new SyntaxError(`Unsupported selector: ${selector}`);
  }
  return {
    tag: match[1]?.toLowerCase() ?? null,
    id: match[2]?.slice(1) ?? null,
    className: match[3]?.slice(1) ?? null,
    attribute: match[4] ?? null,
    attributeValue: typeof match[5] === "string" ? match[5] : null
  };
}

function parseSelector(selector: string): SimpleSelector[] {
  if (selector.trim() !== selector || selector.length === 0 || /\s{2,}/.test(selector)) {
    throw new SyntaxError(`Unsupported selector: ${selector}`);
  }
  return selector.split(" ").map(parseSimpleSelector);
}

function matchesSimpleSelector(element: Element, selector: SimpleSelector): boolean {
  if (selector.tag && element.nodeName.toLowerCase() !== selector.tag) {
    return false;
  }
  if (selector.id && element.id !== selector.id) {
    return false;
  }
  if (selector.className && !element.classList.contains(selector.className)) {
    return false;
  }
  if (selector.attribute) {
    const attributeValue = element.getAttribute(selector.attribute);
    if (attributeValue === null) {
      return false;
    }
    if (selector.attributeValue !== null) {
      return attributeValue === selector.attributeValue;
    }
  }
  return true;
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function querySelectorWithin(root: Node, selector: string, limit = Number.POSITIVE_INFINITY): Element[] {
  const parts = parseSelector(selector);
  const targetSelector = parts[parts.length - 1];
  const matches: Element[] = [];
  const stack = Array.from(root.childNodes).reverse();

  while (stack.length > 0) {
    const node = stack.pop() as Node;
    if (!(node instanceof Element)) {
      continue;
    }
    if (matchesSimpleSelector(node, targetSelector)) {
      let ancestor = node.parentElement;
      let partIndex = parts.length - 2;
      while (partIndex >= 0 && ancestor) {
        if (matchesSimpleSelector(ancestor, parts[partIndex])) {
          partIndex--;
        }
        ancestor = ancestor.parentElement;
      }
      if (partIndex < 0) {
        matches.push(node);
        if (matches.length === limit) {
          return matches;
        }
      }
    }
    for (let index = node.childNodes.length - 1; index >= 0; index--) {
      stack.push(node.childNodes[index]);
    }
  }
  return matches;
}

const ESCAPE_LOOKUP: { [key: string]: string } = {
  "&": "&amp;",
  ">": "&gt;",
  "<": "&lt;",
  '"': "&quot;",
  "'": "&#39;"
};

const ESCAPE_REGEX = /[&><"']/g;

function escapeHtml(str: string | any): string {
  if (typeof str !== "string") {
    return String(str);
  }

  if (ESCAPE_REGEX.test(str) === false) {
    return str;
  }

  return str.replace(ESCAPE_REGEX, (match) => ESCAPE_LOOKUP[match]).replace(/&amp;amp;/g, "&amp;");
}

const selfClosingTags = [
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
  "!doctype"
];

const rawTextTags = ["script", "style"];

// eslint-disable-next-line sonarjs/cognitive-complexity
export function domToHtml(dom: Node, rawText = false): string {
  if (dom.nodeType === 3) {
    return rawText ? dom.textContent : escapeHtml(dom.textContent);
  }

  if (dom.nodeType === 8) {
    const data = dom.nodeValue;
    if (/^>|^->|<!--|--!?>|<!-$|\0/.test(data)) {
      throw new DOMException("Comment data cannot be represented as an HTML comment", "InvalidCharacterError");
    }
    return `<!--${data}-->`;
  }

  if (dom.nodeType === 10) {
    return "<!DOCTYPE html>";
  }

  if (dom.nodeType === 9) {
    return dom.childNodes.map((child) => domToHtml(child)).join("");
  }

  if (dom.nodeType === 1) {
    const element = dom as Element;
    const name = (element.namespaceURI === HTML_NAMESPACE ? element.nodeName.toLowerCase() : element.nodeName);
    let str = "<" + name;

    for (let i = 0, l = dom.attributes.length; i < l; i++) {
      const attr = dom.attributes[i];
      str += " " + attr.nodeName + '="' + escapeHtml(attr.nodeValue) + '"';
    }

    if (selfClosingTags.indexOf(name) === -1) {
      str += ">";
      const children = dom instanceof HTMLTemplateElement ? dom.content.childNodes : dom.childNodes;
      if (children && children.length > 0) {
        for (let i = 0, l = children.length; i < l; i++) {
          const child = domToHtml(children[i], element.namespaceURI === HTML_NAMESPACE && rawTextTags.includes(name));
          if (child) {
            str += child;
          }
        }
      }
      str += "</" + name + ">";
    } else {
      str += "/>";
    }

    return str;
  }

  return "";
}

interface ObjectIndexItem {
  tagName: string;
  startsAt: number;
  endsAt: number | null;
  contentStartsAt: number;
  contentEndsAt: number | null;
  attributes: { [key: string]: any };
  children: ObjectIndexItem[];
  nodeValue: string | null;
}

interface ObjectIndexItemWithContent extends ObjectIndexItem {
  endsAt: number;
  contentEndsAt: number;
  children: ObjectIndexItemWithContent[];
}

type ObjectIndexList = Array<ObjectIndexItem>;

const MAX_HTML_PARSER_DEPTH = 15000;
const MAX_HTML_PARSER_NODES = 100000;

function assertParserDepth(depth: number) {
  if (depth > MAX_HTML_PARSER_DEPTH) {
    throw new Error("HTML input exceeds maximum parser depth");
  }
}

function assertParserNodes(nodes: number) {
  if (nodes > MAX_HTML_PARSER_NODES) {
    throw new Error("HTML input exceeds maximum parser nodes");
  }
}

function createTextIndexItem(startsAt: number, endsAt: number, nodeValue: string): ObjectIndexItemWithContent {
  return {
    tagName: "#text",
    startsAt,
    endsAt,
    contentStartsAt: startsAt,
    contentEndsAt: endsAt,
    attributes: {},
    children: [],
    nodeValue
  };
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function findTexts(item: ObjectIndexItemWithContent, html: string) {
  const stack = [item];

  while (stack.length) {
    const current = stack.pop() as ObjectIndexItemWithContent;
    const originalChildren = current.children;
    const newChildren: ObjectIndexItemWithContent[] = [];

    if (originalChildren.length) {
      for (let i = 0; i < originalChildren.length; i++) {
        const child = originalChildren[i];
        const nextChild = originalChildren[i + 1];

        if (i === 0 && child.startsAt > current.contentStartsAt) {
          const childContent = html.substring(current.contentStartsAt, child.startsAt);
          newChildren.push(
            createTextIndexItem(current.contentStartsAt, current.contentStartsAt + childContent.length, childContent)
          );
        }

        newChildren.push(child);

        if (nextChild && child.endsAt < nextChild.startsAt) {
          const childContent = html.substring(child.endsAt, nextChild.startsAt);
          newChildren.push(createTextIndexItem(child.endsAt, child.endsAt + childContent.length, childContent));
        }

        if (!nextChild && child.endsAt < current.contentEndsAt) {
          const childContent = html.substring(child.endsAt, current.contentEndsAt);
          newChildren.push(createTextIndexItem(child.endsAt, current.contentEndsAt, childContent));
        }
      }

      for (let i = originalChildren.length - 1; i >= 0; i--) {
        stack.push(originalChildren[i]);
      }
    } else {
      const childContent = html.substring(current.contentStartsAt, current.contentEndsAt);

      if (childContent.length) {
        newChildren.push(createTextIndexItem(current.contentStartsAt, current.contentEndsAt, childContent));
      }
    }

    current.children = newChildren;
  }
}

function createDomNode<T extends Node>({ item, document }: { item: ObjectIndexItemWithContent; document: Document }): T {
  if (item.tagName === "#text") {
    return document.createTextNode(item.nodeValue as string) as unknown as T;
  }

  const node = (item.tagName === "#document-fragment"
    ? document.createDocumentFragment()
    : document.createElement(item.tagName)) as unknown as T;

  for (const key in item.attributes) {
    node.setAttribute(key, item.attributes[key]);
  }

  return node;
}

function convertToDom<T extends Node>({ item, document }: { item: ObjectIndexItemWithContent; document: Document }): T {
  const node = createDomNode<T>({ item, document });
  const stack: { item: ObjectIndexItemWithContent; parent: Node }[] = item.children
    .map((child) => ({ item: child, parent: node }))
    .reverse();

  while (stack.length) {
    const { item: childItem, parent } = stack.pop()!;
    const childNode = createDomNode({ item: childItem, document });
    const target = parent instanceof HTMLTemplateElement ? parent.content : parent;
    target.appendChild(childNode);

    for (let i = childItem.children.length - 1; i >= 0; i--) {
      stack.push({ item: childItem.children[i], parent: childNode });
    }
  }

  return node;
}

// eslint-disable-next-line sonarjs/cognitive-complexity
function getObjectIndexTree({ html, document }: { html: string; document: Document }): DocumentFragment {
  let item;
  // eslint-disable-next-line sonarjs/super-linear-regex
  const regex = RegExp("<([^>|^!]+)>", "g");
  const items: ObjectIndexList = [];
  const openItems: ObjectIndexList = [];
  let nodeCount = 0;

  // Make the initial list of items.
  while ((item = regex.exec(html))) {
    // If is a closing tag
    if (item[0].startsWith("</")) {
      const lastOpenedItem = openItems.pop();
      if (lastOpenedItem) {
        lastOpenedItem.endsAt = item.index + item[0].length;
        lastOpenedItem.contentEndsAt = item.index;

        // Find the last opened item again, this will be the parent of the current item.
        const parent = openItems[openItems.length - 1];
        if (parent) {
          // Add the last opened item as a child of the parent.
          parent.children.push(lastOpenedItem);
        } else {
          items.push(lastOpenedItem);
        }
      }

      continue;
    }

    // If is an opening tag
    const element: ObjectIndexItem = {
      tagName: item[1].split(" ")[0],
      startsAt: item.index,
      endsAt: null,
      contentStartsAt: item.index + item[0].length,
      contentEndsAt: null,
      attributes: {},
      children: [],
      nodeValue: null
    };

    nodeCount++;
    assertParserNodes(nodeCount);

    // Find the attributes of the tag.
    let string = (item[1] || "").substring(element.tagName.length + 1).replace(/\/$/g, "");
    // eslint-disable-next-line sonarjs/super-linear-regex
    const attributesWithValues = string.match(/\S+="[^"]+"/g);

    if (attributesWithValues) {
      for (const attribute of attributesWithValues) {
        const [name, ...value] = attribute.trim().split("=");
        string = string.replace(attribute, "");
        if (value) {
          element.attributes[name] = value.join("=").replace(/(^"|"$)/g, "");
        }
      }
    }

    const attributesWithBooleanValues = string.match(/\s\S+=[^"]+/g);
    if (attributesWithBooleanValues) {
      for (const attribute of attributesWithBooleanValues) {
        const [name, ...value] = attribute.trim().split("=");
        string = string.replace(attribute, "");
        if (value) {
          element.attributes[name] = value.join("=").replace(/(^"|"$)/g, "");
        }
      }
    }

    const attributesWithEmptyValues = string.match(/\s?\S+/g);
    if (attributesWithEmptyValues) {
      for (const attribute of attributesWithEmptyValues) {
        const name = attribute.trim();
        element.attributes[name] = true;
      }
    }

    // If the tag is self closing
    if (item[0].endsWith("/>")) {
      assertParserDepth(openItems.length + 1);
      element.endsAt = element.startsAt + item[0].length;
      element.contentStartsAt = element.contentEndsAt = element.endsAt;

      // Find the last opened item, this will be the parent of the current item.
      const parent = openItems[openItems.length - 1];
      if (parent) {
        // Add the last opened item as a child of the parent.
        parent.children.push(element);
        continue;
      }
    }

    if (item[0].endsWith("/>")) {
      items.push(element);
    } else {
      assertParserDepth(openItems.length + 1);
      openItems.push(element);
    }
  }

  while (openItems.length) {
    const openItem = openItems.pop() as ObjectIndexItem;
    openItem.endsAt = html.length;
    openItem.contentEndsAt = html.length;

    const parent = openItems[openItems.length - 1];
    if (parent) {
      parent.children.push(openItem);
    } else {
      items.push(openItem);
    }
  }

  const fragmentItem: ObjectIndexItemWithContent = {
    tagName: "#document-fragment",
    startsAt: 0,
    endsAt: html.length,
    contentStartsAt: 0,
    contentEndsAt: html.length,
    attributes: {},
    children: items as ObjectIndexItemWithContent[],
    nodeValue: null
  };

  findTexts(fragmentItem, html);

  return convertToDom<DocumentFragment>({ item: fragmentItem, document });
}

// First we create a tree of object indexes from the HTML string.
// The resulting array is then reordered to match the order of the html string.
// And to move the children to the correct position in its parents.
// This resulting array is populated with a object node version of the object index.
// If the final result have more than 1 node, then return a document fragment node.
// If the final result have 1 node, then return the node.

export function htmlToDom(html: string): Element | Text | DocumentFragment {
  // Search for the opening and closing tags of the root element.
  // The opening tag could be in the middle of the string, so we need to
  // search for the first opening tag.
  // eslint-disable-next-line sonarjs/super-linear-regex
  const openingTag = html.match(/<[^>]+>/g);

  const document = new Document();

  // If the opening tag is not found, return a document fragment node with the html string as text content.
  if (!openingTag) {
    const documentFragment = document.createDocumentFragment();
    documentFragment.appendChild(document.createTextNode(html));
    return documentFragment;
  }

  const fragment = getObjectIndexTree({ html, document });

  if (fragment.childNodes.length > 1) {
    return fragment;
  }

  const onlyChild = fragment.firstChild;
  return onlyChild ? fragment.removeChild(onlyChild) as Element | Text : fragment;
}
