import type { PopStateEvent, SubmitEvent } from "./dom";

type EventState = {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  path: EventTarget[];
  phase: number;
  stopped: boolean;
  immediate: boolean;
  passive: boolean;
  canceled: boolean;
};

const states = new WeakMap<Event, EventState>();

export class Event implements globalThis.Event {
  static readonly NONE = 0;
  static readonly CAPTURING_PHASE = 1;
  static readonly AT_TARGET = 2;
  static readonly BUBBLING_PHASE = 3;
  readonly NONE = 0;
  readonly CAPTURING_PHASE = 1;
  readonly AT_TARGET = 2;
  readonly BUBBLING_PHASE = 3;
  readonly isTrusted = false;
  readonly timeStamp = Date.now();
  bubbles: boolean;
  cancelable: boolean;
  composed: boolean;

  constructor(public type: string, public options: EventInit = {}) {
    this.type = String(type);
    this.bubbles = Boolean(options.bubbles);
    this.cancelable = Boolean(options.cancelable);
    this.composed = Boolean(options.composed);
    states.set(this, {
      target: null, currentTarget: null, path: [], phase: 0,
      stopped: false, immediate: false, passive: false, canceled: false,
    });
  }

  get target(): any { return states.get(this)!.target; }
  get srcElement(): any { return this.target; }
  get currentTarget(): any { return states.get(this)!.currentTarget; }
  get eventPhase(): number { return states.get(this)!.phase; }
  get defaultPrevented(): boolean { return states.get(this)!.canceled; }
  get propagationStopped(): boolean { return this.cancelBubble; }
  get cancelBubble(): boolean { return states.get(this)!.stopped; }
  set cancelBubble(value: boolean) { if (value) { this.stopPropagation(); } }
  get returnValue(): boolean { return !this.defaultPrevented; }
  set returnValue(value: boolean) { if (!value) { this.preventDefault(); } }

  composedPath(): globalThis.EventTarget[] {
    // DOM types describe the host's class, while the path contains runtime targets.
    return [...states.get(this)!.path] as unknown as globalThis.EventTarget[];
  }

  initEvent(type: string, bubbles = false, cancelable = false): void {
    const state = states.get(this)!;
    if (state.path.length) { return; }
    this.type = String(type);
    this.bubbles = Boolean(bubbles);
    this.cancelable = Boolean(cancelable);
    state.target = null;
    state.stopped = state.immediate = state.canceled = false;
  }

  preventDefault(): void {
    const state = states.get(this)!;
    if (this.cancelable && !state.passive) { state.canceled = true; }
  }

  stopPropagation(): void { states.get(this)!.stopped = true; }

  stopImmediatePropagation(): void {
    const state = states.get(this)!;
    state.stopped = state.immediate = true;
  }
}

export class FocusEvent extends Event {
  readonly relatedTarget: EventTarget | null;

  constructor(type: string, options: EventInit & { relatedTarget?: EventTarget | null } = {}) {
    super(type, options);
    this.relatedTarget = options.relatedTarget ?? null;
  }
}

export class HashChangeEvent extends Event {
  readonly oldURL: string;
  readonly newURL: string;

  constructor(type: string, options: HashChangeEventInit = {}) {
    super(type, options);
    this.oldURL = options.oldURL ?? "";
    this.newURL = options.newURL ?? "";
  }
}

const modifierOptions = {
  Alt: "altKey",
  Control: "ctrlKey",
  Meta: "metaKey",
  Shift: "shiftKey",
  AltGraph: "modifierAltGraph",
  CapsLock: "modifierCapsLock",
  Fn: "modifierFn",
  FnLock: "modifierFnLock",
  Hyper: "modifierHyper",
  NumLock: "modifierNumLock",
  ScrollLock: "modifierScrollLock",
  Super: "modifierSuper",
  Symbol: "modifierSymbol",
  SymbolLock: "modifierSymbolLock",
} as const satisfies Record<string, keyof EventModifierInit>;
const modifierEntries = Object.entries(modifierOptions);

class ModifiedUIEvent extends Event {
  readonly detail: number;
  readonly view: Window | null;
  readonly which: number;
  #modifiers: Set<string>;

  constructor(type: string, options: EventModifierInit) {
    super(type, options);
    this.detail = options.detail ?? 0;
    this.view = options.view ?? null;
    this.which = options.which ?? 0;
    this.#modifiers = new Set();
    for (const [name, option] of modifierEntries) {
      if (options[option]) { this.#modifiers.add(name); }
    }
  }

  get altKey(): boolean { return this.#modifiers.has("Alt"); }
  get ctrlKey(): boolean { return this.#modifiers.has("Control"); }
  get metaKey(): boolean { return this.#modifiers.has("Meta"); }
  get shiftKey(): boolean { return this.#modifiers.has("Shift"); }

  getModifierState(key: string): boolean { return this.#modifiers.has(key); }
}

export class MouseEvent extends ModifiedUIEvent {
  readonly button: number;
  readonly buttons: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly screenX: number;
  readonly screenY: number;
  readonly movementX: number;
  readonly movementY: number;
  readonly relatedTarget: globalThis.EventTarget | null;

  constructor(type: string, options: MouseEventInit = {}) {
    super(type, options);
    this.button = options.button ?? 0;
    this.buttons = options.buttons ?? 0;
    this.clientX = options.clientX ?? 0;
    this.clientY = options.clientY ?? 0;
    this.screenX = options.screenX ?? 0;
    this.screenY = options.screenY ?? 0;
    this.movementX = options.movementX ?? 0;
    this.movementY = options.movementY ?? 0;
    this.relatedTarget = options.relatedTarget ?? null;
  }

  get x(): number { return this.clientX; }
  get y(): number { return this.clientY; }
}

export class KeyboardEvent extends ModifiedUIEvent {
  static readonly DOM_KEY_LOCATION_STANDARD = 0;
  static readonly DOM_KEY_LOCATION_LEFT = 1;
  static readonly DOM_KEY_LOCATION_RIGHT = 2;
  static readonly DOM_KEY_LOCATION_NUMPAD = 3;
  readonly DOM_KEY_LOCATION_STANDARD = KeyboardEvent.DOM_KEY_LOCATION_STANDARD;
  readonly DOM_KEY_LOCATION_LEFT = KeyboardEvent.DOM_KEY_LOCATION_LEFT;
  readonly DOM_KEY_LOCATION_RIGHT = KeyboardEvent.DOM_KEY_LOCATION_RIGHT;
  readonly DOM_KEY_LOCATION_NUMPAD = KeyboardEvent.DOM_KEY_LOCATION_NUMPAD;
  readonly key: string;
  readonly code: string;
  readonly location: number;
  readonly repeat: boolean;
  readonly isComposing: boolean;
  readonly charCode: number;
  readonly keyCode: number;

  constructor(type: string, options: KeyboardEventInit = {}) {
    super(type, options);
    this.key = options.key ?? "";
    this.code = options.code ?? "";
    this.location = options.location ?? KeyboardEvent.DOM_KEY_LOCATION_STANDARD;
    this.repeat = Boolean(options.repeat);
    this.isComposing = Boolean(options.isComposing);
    this.charCode = options.charCode ?? 0;
    this.keyCode = options.keyCode ?? 0;
  }
}

type Callback<T extends Event = Event> = ((event: T) => unknown) | { handleEvent(event: T): unknown };
type Handler = (this: EventTarget, event: Event) => unknown;
type EventMap = {
  click: MouseEvent; dblclick: MouseEvent; mousedown: MouseEvent; mouseup: MouseEvent; mousemove: MouseEvent;
  mouseenter: MouseEvent; mouseleave: MouseEvent; mouseover: MouseEvent; mouseout: MouseEvent;
  contextmenu: MouseEvent; focus: FocusEvent; blur: FocusEvent; focusin: FocusEvent; focusout: FocusEvent;
  keydown: KeyboardEvent; keyup: KeyboardEvent; keypress: KeyboardEvent;
  submit: SubmitEvent; popstate: PopStateEvent; hashchange: HashChangeEvent;
};
const handlerTypes = [
  "click", "dblclick", "mousedown", "mouseup", "mousemove", "mouseenter", "mouseleave", "mouseover", "mouseout",
  "contextmenu", "focus", "blur", "focusin", "focusout", "submit", "popstate", "hashchange", "unload", "reset", "change", "input", "beforeinput",
  "select", "selectionchange", "keydown", "keyup", "keypress", "pointerdown", "pointerup", "pointermove", "pointercancel",
  "pointerenter", "pointerleave", "pointerover", "pointerout", "wheel", "scroll", "load", "error", "abort", "resize",
  "touchstart", "touchmove", "touchend", "touchcancel", "compositionstart", "compositionupdate", "compositionend",
  "copy", "cut", "paste", "drag", "dragstart", "dragend", "dragenter", "dragleave", "dragover", "drop",
] as const;
type Handlers = {
  [K in (typeof handlerTypes)[number] as `on${K}`]:
    ((this: EventTarget, event: K extends keyof EventMap ? EventMap[K] : Event) => unknown) | null;
};
type Listener = {
  callback: Callback;
  capture: boolean;
  once: boolean;
  passive: boolean;
  removed: boolean;
  signal?: AbortSignal;
  abort?: () => void;
};

export class EventTarget {
  #listeners = new Map<string, Listener[]>();
  #handlers = new Map<string, { callback: Handler; listener: Callback }>();

  protected get eventParent(): EventTarget | null { return null; }
  protected prepareClickActivation(): ((canceled: boolean) => void) | null { return null; }

  protected clearEventListeners(): void {
    for (const [type, entries] of this.#listeners) {
      while (entries.length) { this.#remove(type, entries[entries.length - 1]); }
    }
    this.#handlers.clear();
  }

  addEventListener<K extends keyof EventMap>(type: K, callback: Callback<EventMap[K]> | null, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, callback: Callback | null, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, callback: Callback<any> | null, options?: boolean | AddEventListenerOptions): void {
    if (typeof callback !== "function" && (typeof callback !== "object" || callback === null)) { return; }
    const name = String(type);
    const flags = typeof options === "boolean" ? { capture: options } : options;
    const capture = Boolean(flags?.capture);
    const signal = flags?.signal;
    if (signal?.aborted) { return; }
    const listeners = this.#listeners.get(name) ?? [];
    if (listeners.some((item) => item.callback === callback && item.capture === capture)) { return; }
    const entry: Listener = { callback, capture, once: Boolean(flags?.once), passive: Boolean(flags?.passive), removed: false };
    if (signal) {
      entry.signal = signal;
      entry.abort = () => this.#remove(name, entry);
      signal.addEventListener("abort", entry.abort, { once: true });
    }
    listeners.push(entry);
    this.#listeners.set(name, listeners);
  }

  removeEventListener<K extends keyof EventMap>(type: K, callback: Callback<EventMap[K]> | null, options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, callback: Callback | null, options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, callback: Callback<any> | null, options?: boolean | EventListenerOptions): void {
    const name = String(type);
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const entry = this.#listeners.get(name)?.find((item) => item.callback === callback && item.capture === capture);
    if (entry) { this.#remove(name, entry); }
  }

  #remove(type: string, entry: Listener): void {
    if (entry.removed) { return; }
    entry.removed = true;
    if (entry.abort) { entry.signal?.removeEventListener("abort", entry.abort); }
    const listeners = this.#listeners.get(type)!;
    listeners.splice(listeners.indexOf(entry), 1);
    if (!listeners.length) { this.#listeners.delete(type); }
  }

  #invoke({ event, state, phase, capture }: { event: Event; state: EventState; phase: number; capture: boolean }): void {
    if (state.stopped) { return; }
    state.currentTarget = this;
    state.phase = phase;
    const name = event.type;
    const entries = this.#listeners.get(name);
    if (!entries) { return; }
    for (const entry of [...entries]) {
      if (state.immediate) { break; }
      if (entry.removed || entry.capture !== capture) { continue; }
      if (entry.signal?.aborted) { this.#remove(name, entry); continue; }
      if (entry.once) { this.#remove(name, entry); }
      state.passive = entry.passive;
      try {
        if (typeof entry.callback === "function") {
          entry.callback.call(this, event);
        } else if (typeof entry.callback.handleEvent === "function") {
          entry.callback.handleEvent(event);
        }
      } finally {
        state.passive = false;
        // Some delegated implementations rebind these while calling their handlers.
        for (const key of ["target", "currentTarget"] as const) {
          if (Object.getOwnPropertyDescriptor(event, key)?.configurable) { Reflect.deleteProperty(event, key); }
        }
      }
    }
  }

  dispatchEvent(event: Event | globalThis.Event): boolean {
    const state = states.get(event as Event);
    if (!state) { throw new TypeError("Expected a NodeRuntime Event"); }
    if (state.path.length || !event.type) { throw new DOMException("The event cannot be dispatched", "InvalidStateError"); }
    const path: EventTarget[] = [this];
    for (let parent = this.eventParent; parent; parent = parent.eventParent) { path.push(parent); }
    const local = event as Event;
    state.target = this;
    state.path = path;
    let finishClick: ((canceled: boolean) => void) | null = null;
    try {
      if (local instanceof MouseEvent && local.type === "click") {
        for (const target of local.bubbles ? path : [this]) {
          finishClick = target.prepareClickActivation();
          if (finishClick) { break; }
        }
      }
      for (let index = path.length - 1; index > 0 && !state.stopped; index--) {
        path[index].#invoke({ event: local, state, phase: Event.CAPTURING_PHASE, capture: true });
      }
      this.#invoke({ event: local, state, phase: Event.AT_TARGET, capture: true });
      this.#invoke({ event: local, state, phase: Event.AT_TARGET, capture: false });
      if (event.bubbles) {
        for (let index = 1; index < path.length && !state.stopped; index++) {
          path[index].#invoke({ event: local, state, phase: Event.BUBBLING_PHASE, capture: false });
        }
      }
    } finally {
      state.currentTarget = null;
      state.phase = Event.NONE;
      state.path = [];
      state.stopped = state.immediate = false;
    }
    finishClick?.(state.canceled);
    return !state.canceled;
  }

  #getEventHandler(type: string): Handler | null {
    return this.#handlers.get(type)?.callback ?? null;
  }

  #setEventHandler(type: string, callback: Handler | null): void {
    const previous = this.#handlers.get(type);
    if (typeof callback !== "function") {
      if (previous) {
        this.removeEventListener(type, previous.listener);
        this.#handlers.delete(type);
      }
    } else if (previous) {
      previous.callback = callback;
    } else {
      const entry = {
        callback,
        listener: (event: Event) => {
          if (entry.callback.call(this, event) === false) { event.preventDefault(); }
        },
      };
      this.#handlers.set(type, entry);
      this.addEventListener(type, entry.listener);
    }
  }

  static {
    for (const type of handlerTypes) {
      Object.defineProperty(this.prototype, `on${type}`, {
        configurable: true,
        enumerable: true,
        get(this: EventTarget) { return this.#getEventHandler(type); },
        set(this: EventTarget, callback: Handler | null) { this.#setEventHandler(type, callback); },
      });
    }
  }
}

export interface EventTarget extends Handlers {}
