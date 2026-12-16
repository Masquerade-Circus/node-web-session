/* Modified for independent distribution as NodeRuntime. */
import { AsyncLocalStorage } from "node:async_hooks";
import {
  CharacterData, Comment, detachDocument, Document, DocumentFragment, DocumentType, DomAttribute, Element, Event, EventTarget, FocusEvent,
  HTMLFormElement, HTMLIFrameElement, HTMLTemplateElement, KeyboardEvent, MouseEvent, Node, PopStateEvent, SubmitEvent, SVGElement, Text,
} from "./dom";
import { HashChangeEvent } from "./dom-events";
import { MutationObserver } from "./dom-observer";
import { ServerStorage } from "./server-storage";

type BrowserHistoryEntry = {
  url: URL;
  state: unknown;
  page: symbol;
};

type LocationNavigation = { kind: "push" | "replace"; url: string | URL } | { kind: "reload" };
const navigateLocation = Symbol("navigateLocation");
const replaceDocument = Symbol("replaceDocument");
const locationHistories = new WeakMap<BrowserLocation, BrowserHistory>();
const unloadingLocations = new WeakSet<BrowserLocation>();

type RuntimeContext = {
  browser: BrowserWindow;
  stores: Map<symbol, Record<string | symbol, unknown>>;
};

const runtimeContext = new AsyncLocalStorage<RuntimeContext>();
let baseBrowser: BrowserWindow | null = null;
let defaultSessionUrl = "https://runtime.invalid/";
let globalsInstalled = false;

function installRuntimeGlobals(): void {
  if (globalsInstalled) {
    return;
  }

  const descriptors: PropertyDescriptorMap = {};
  const names = [
    "browser", "window", "document", "location", "history", "localStorage", "sessionStorage",
    "Window", "Location", "History", "Storage",
    "Node", "Element", "Document", "DocumentFragment", "DocumentType", "HTMLFormElement", "HTMLIFrameElement", "HTMLTemplateElement",
    "SVGElement", "Attr", "CharacterData", "Text", "Comment",
    "Event", "EventTarget", "FocusEvent", "KeyboardEvent", "MouseEvent", "SubmitEvent", "PopStateEvent", "MutationObserver",
  ] as const satisfies readonly (keyof BrowserWindow | "browser")[];
  for (const name of names) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    if (previous?.configurable === false) {
      throw new TypeError(`NodeRuntime cannot install the non-configurable global ${name}`);
    }
    descriptors[name] = {
      configurable: true,
      enumerable: previous?.enumerable ?? false,
      get() {
        const browser = runtimeContext.getStore()?.browser ?? baseBrowser;
        if (browser) {
          return name === "browser" ? browser : browser[name];
        }
        return previous?.get ? previous.get.call(globalThis) : previous?.value;
      },
    };
  }

  const previousFetch = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  const hostFetch = globalThis.fetch;
  if (typeof hostFetch === "function") {
    if (previousFetch?.configurable === false) {
      throw new TypeError("NodeRuntime cannot install the non-configurable global fetch");
    }
    descriptors.fetch = {
      configurable: true,
      enumerable: previousFetch?.enumerable ?? false,
      writable: previousFetch?.writable ?? true,
      value: function fetch(...args: Parameters<typeof hostFetch>) {
        const browser = runtimeContext.getStore()?.browser ?? baseBrowser;
        const [input] = args;
        // A malformed URL with a scheme must not inherit the active page's URL.
        if (browser && typeof input === "string" && !/^[\x00-\x20]*[a-z][a-z\d+.-]*:/i.test(input.replace(/[\t\n\r]/g, ""))) {
          try {
            args[0] = new URL(input, browser.location.href);
          } catch {
            // Keep the original input so the host fetch handles the rejection.
          }
        }
        return hostFetch(...args);
      },
    };
  }
  Object.defineProperties(globalThis, descriptors);
  globalsInstalled = true;
}

class BrowserWindow extends EventTarget {
  readonly window = this;
  #document: Document;
  readonly location: BrowserLocation;
  readonly history: BrowserHistory;
  readonly localStorage = new ServerStorage();
  readonly sessionStorage = new ServerStorage();

  readonly Window: typeof BrowserWindow = BrowserWindow;
  readonly Location = BrowserLocation;
  readonly History = BrowserHistory;
  readonly Storage = ServerStorage;
  readonly Node = Node;
  readonly Element = Element;
  readonly Document = Document;
  readonly DocumentFragment = DocumentFragment;
  readonly DocumentType = DocumentType;
  readonly HTMLFormElement = HTMLFormElement;
  readonly HTMLIFrameElement = HTMLIFrameElement;
  readonly HTMLTemplateElement = HTMLTemplateElement;
  readonly SVGElement = SVGElement;
  readonly Attr = DomAttribute;
  readonly CharacterData = CharacterData;
  readonly Text = Text;
  readonly Comment = Comment;
  readonly Event = Event;
  readonly EventTarget = EventTarget;
  readonly FocusEvent = FocusEvent;
  readonly KeyboardEvent = KeyboardEvent;
  readonly MouseEvent = MouseEvent;
  readonly SubmitEvent = SubmitEvent;
  readonly PopStateEvent = PopStateEvent;
  readonly MutationObserver = MutationObserver;

  constructor(initialUrl: URL) {
    super();
    this.location = new BrowserLocation(initialUrl);
    this.history = new BrowserHistory(this, initialUrl);
    locationHistories.set(this.location, this.history);
    this.#document = this.#createDocument();
  }

  get document(): Document {
    return this.#document;
  }

  get fetch(): typeof globalThis.fetch {
    return globalThis.fetch;
  }

  #createDocument(): Document {
    const document = new Document(this);
    document.location = this.location as unknown as Location;
    return document;
  }

  [replaceDocument](): void {
    this.clearEventListeners();
    this.#document[detachDocument]();
    this.#document = this.#createDocument();
  }
}

class BrowserLocation {
  private url: URL;

  constructor(url: URL) {
    this.url = new URL(url.href);
  }

  get href(): string {
    return this.url.href;
  }

  set href(value: string) {
    this.assign(value);
  }

  assign(url: string | URL): void {
    this.#navigate({ kind: "push", url });
  }

  replace(url: string | URL): void {
    this.#navigate({ kind: "replace", url });
  }

  reload(): void {
    this.#navigate({ kind: "reload" });
  }

  #navigate(navigation: LocationNavigation): void {
    const history = locationHistories.get(this);
    if (history) {
      history[navigateLocation](navigation);
    } else if (navigation.kind !== "reload") {
      this.setUrl(new URL(navigation.url, this.href));
    }
  }

  get origin(): string {
    return this.url.origin;
  }

  get hostname(): string {
    return this.url.hostname;
  }

  get protocol(): string {
    return this.url.protocol;
  }

  get port(): string {
    return this.url.port;
  }

  get pathname(): string {
    return this.url.pathname;
  }

  get search(): string {
    return this.url.search;
  }

  get hash(): string {
    return this.url.hash;
  }

  setUrl(url: URL): void {
    if (unloadingLocations.has(this)) { return; }
    this.url = new URL(url.href);
  }
}

class BrowserHistory {
  private entries: BrowserHistoryEntry[];
  private index = 0;
  private readonly initialUrl: URL;

  constructor(
    private readonly target: BrowserWindow,
    initialUrl: URL
  ) {
    this.initialUrl = new URL(initialUrl.href);
    this.entries = [{ url: this.initialUrl, state: null, page: Symbol() }];
  }

  get state(): unknown {
    return this.entries[this.index].state;
  }

  get length(): number {
    return this.entries.length;
  }

  pushState(state: unknown, _unused: string, url?: string | URL | null): void {
    if (unloadingLocations.has(this.target.location)) { return; }
    const nextUrl = this.resolveUrl(url);
    this.#pushEntry({ url: nextUrl, state, page: this.entries[this.index].page });
    this.target.location.setUrl(nextUrl);
  }

  replaceState(state: unknown, _unused: string, url?: string | URL | null): void {
    if (unloadingLocations.has(this.target.location)) { return; }
    const nextUrl = this.resolveUrl(url);
    this.entries[this.index] = { url: nextUrl, state, page: this.entries[this.index].page };
    this.target.location.setUrl(nextUrl);
  }

  [navigateLocation](navigation: LocationNavigation): void {
    const location = this.target.location;
    if (unloadingLocations.has(location)) { return; }
    const oldURL = location.href;
    if (navigation.kind === "reload") {
      const url = new URL(oldURL);
      this.#unload();
      location.setUrl(url);
      this.target[replaceDocument]();
      return;
    }

    const url = this.resolveUrl(navigation.url);
    const newURL = url.href;
    const sameWithoutFragment = oldURL.split("#", 1)[0] === newURL.split("#", 1)[0];
    if (url.origin === "null" && !sameWithoutFragment) {
      throw new DOMException("Navigation cannot establish a new opaque origin", "SecurityError");
    }
    const fragmentOnly = sameWithoutFragment && oldURL !== newURL;
    if (!fragmentOnly) { this.#unload(); }

    const entry = { url, state: null, page: fragmentOnly ? this.entries[this.index].page : Symbol() };
    if (navigation.kind === "replace") {
      this.entries[this.index] = entry;
    } else {
      this.#pushEntry(entry);
    }
    location.setUrl(url);
    if (fragmentOnly) {
      this.target.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL }));
    } else {
      this.target[replaceDocument]();
    }
  }

  #pushEntry(entry: BrowserHistoryEntry): void {
    this.entries.splice(this.index + 1, this.entries.length, entry);
    this.index++;
  }

  #unload(): void {
    // Keep the outgoing entry coherent until its synchronous handlers finish.
    const location = this.target.location;
    unloadingLocations.add(location);
    try {
      this.target.dispatchEvent(new Event("unload"));
    } finally {
      unloadingLocations.delete(location);
    }
  }

  back(): void {
    this.go(-1);
  }

  forward(): void {
    this.go(1);
  }

  go(delta = 0): void {
    if (unloadingLocations.has(this.target.location) || !Number.isInteger(delta) || delta === 0) {
      return;
    }
    const nextIndex = this.index + delta;
    if (nextIndex < 0 || nextIndex >= this.entries.length) {
      return;
    }
    const entry = this.entries[nextIndex];
    const replacesPage = entry.page !== this.entries[this.index].page;
    if (replacesPage) { this.#unload(); }
    this.index = nextIndex;
    this.target.location.setUrl(entry.url);
    if (replacesPage) { this.target[replaceDocument](); }
    this.target.dispatchEvent(new PopStateEvent("popstate", { state: entry.state }));
  }

  reset(): void {
    if (unloadingLocations.has(this.target.location)) { return; }
    this.entries = [{ url: new URL(this.initialUrl.href), state: null, page: this.entries[this.index].page }];
    this.index = 0;
    this.target.location.setUrl(this.initialUrl);
  }

  private resolveUrl(url?: string | URL | null): URL {
    if (url === null || typeof url === "undefined") {
      return new URL(this.target.location.href);
    }
    const resolved = new URL(url, this.target.location.href);
    if (resolved.origin !== this.target.location.origin) {
      throw new DOMException("History state URL must keep the current origin", "SecurityError");
    }
    return resolved;
  }
}

export function getRuntimeStorage(storeKey: symbol): Record<string | symbol, unknown> | null {
  const context = runtimeContext.getStore();
  if (!context) {
    return null;
  }
  let store = context.stores.get(storeKey);
  if (!store) {
    store = {};
    context.stores.set(storeKey, store);
  }
  return store;
}

export function isRuntimeContextActive(): boolean {
  return Boolean(runtimeContext.getStore());
}

export class NodeRuntime {
  static installBrowser({ url }: { url: string | URL }): BrowserWindow {
    const start = new URL(url);
    const browser = new BrowserWindow(start);
    installRuntimeGlobals();
    defaultSessionUrl = start.href;
    baseBrowser = browser;
    return browser;
  }

  static run<T>(callback: () => T, { url = defaultSessionUrl }: { url?: string | URL } = {}): T {
    const browser = new BrowserWindow(new URL(url));
    installRuntimeGlobals();
    return runtimeContext.run({ browser, stores: new Map() }, callback);
  }

  static resetHistory(): void {
    const browser = runtimeContext.getStore()?.browser;
    if (!browser) {
      throw new Error("NodeRuntime.resetHistory() requires an active browser session");
    }
    browser.history.reset();
  }
}

export { BrowserHistory as History, BrowserLocation as Location, BrowserWindow as Window };
