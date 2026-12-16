import type { Element } from "./dom";

const asciiWhitespace = /[\t\n\f\r ]/;

function classToken(token: string): string {
  token = String(token);
  if (token === "") {
    throw new DOMException("A class token must not be empty", "SyntaxError");
  }
  if (asciiWhitespace.test(token)) {
    throw new DOMException("A class token must not contain ASCII whitespace", "InvalidCharacterError");
  }
  return token;
}

export function createClassList(element: Element): DOMTokenList {
  let previous = "";
  let current: string[] = [];
  const tokens = () => {
    const value = element.className;
    if (previous !== value) {
      previous = value;
      current = [...new Set(value.split(/[\t\n\f\r ]+/).filter(Boolean))];
    }
    return current;
  };
  const update = (values: string[]) => {
    if (values.length || element.hasAttribute("class")) {
      element.setAttribute("class", values.join(" "));
    }
  };
  const list = {
    get value(): string {
      return element.className;
    },
    set value(value: string) {
      element.setAttribute("class", String(value));
    },
    get length(): number {
      return tokens().length;
    },
    item(index: number): string | null {
      return tokens()[index >>> 0] ?? null;
    },
    contains(token: string): boolean {
      return tokens().includes(String(token));
    },
    add(...values: string[]): void {
      update([...new Set([...tokens(), ...values.map(classToken)])]);
    },
    remove(...values: string[]): void {
      const removed = new Set(values.map(classToken));
      update(tokens().filter((token) => !removed.has(token)));
    },
    replace(token: string, replacement: string): boolean {
      token = classToken(token);
      replacement = classToken(replacement);
      const values = [...tokens()];
      const index = values.indexOf(token);
      if (index === -1) {
        return false;
      }
      values[index] = replacement;
      update([...new Set(values)]);
      return true;
    },
    toggle(token: string, force?: boolean): boolean {
      token = classToken(token);
      const values = [...tokens()];
      const index = values.indexOf(token);
      const present = index !== -1;
      const next = force === void 0 ? !present : Boolean(force);
      if (present !== next) {
        if (next) {
          values.push(token);
        } else {
          values.splice(index, 1);
        }
        update(values);
      }
      return next;
    },
    supports(): never {
      throw new TypeError("The class attribute does not define supported tokens");
    },
    toString(): string {
      return this.value;
    },
    *entries() {
      for (let index = 0; index < this.length; index++) {
        yield [index, this.item(index)!] as [number, string];
      }
    },
    *keys() {
      for (const [index] of this.entries()) {
        yield index;
      }
    },
    *values() {
      for (const [, value] of this.entries()) {
        yield value;
      }
    },
    [Symbol.iterator]() {
      return this.values();
    },
    forEach(callback: (value: string, index: number, list: DOMTokenList) => void, thisArg?: unknown): void {
      for (const [index, value] of this.entries()) {
        callback.call(thisArg, value, index, indexedList);
      }
    },
  };
  const indexedList = new Proxy(list, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^(0|[1-9]\d*)$/.test(key)) {
        return tokens()[Number(key)];
      }
      return Reflect.get(target, key, receiver);
    },
  }) as unknown as DOMTokenList;
  return indexedList;
}

type Declaration = { value: string; priority: string };
const important = /\s*!\s*important\s*$/i;
const cssProperty = /^-?[a-z][a-z0-9-]*$|^--[\w-]+$/i;

function parseDeclarations(css: string): Map<string, Declaration> {
  const declarations = new Map<string, Declaration>();
  let start = 0;
  let quote = "";
  let depth = 0;
  for (let index = 0; index <= css.length; index++) {
    const char = css[index];
    if (index === css.length || (char === ";" && !quote && depth === 0)) {
      const declaration = css.slice(start, index);
      start = index + 1;
      const colon = declaration.indexOf(":");
      if (colon < 0 || quote || depth !== 0) {
        continue;
      }
      const name = declaration.slice(0, colon).trim();
      const key = name.startsWith("--") ? name : name.toLowerCase();
      const raw = declaration.slice(colon + 1).trim();
      const priority = important.test(raw) ? "important" : "";
      const value = priority ? raw.replace(important, "").trim() : raw;
      if (value && cssProperty.test(key) && (priority || !declarations.get(key)?.priority)) {
        declarations.set(key, { value, priority });
      }
    } else if (char === "\\") {
      index++;
    } else if (quote) {
      if (char === quote) {
        quote = "";
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(" || char === "[" || char === "{") {
      depth++;
    } else if (char === ")" || char === "]" || char === "}") {
      depth--;
    }
  }
  return declarations;
}

export function createInlineStyle(element: Element) {
  let previous: string | null = null;
  let declarations = new Map<string, Declaration>();
  const read = () => {
    const css = element.getAttribute("style");
    if (css !== previous) {
      previous = css;
      declarations = parseDeclarations(css ?? "");
    }
    return declarations;
  };
  const write = (entries: Map<string, Declaration>) => {
    const css = [...entries].map(([key, { value, priority }]) => `${key}: ${value}${priority ? " !important" : ""};`).join("");
    if (css) {
      element.setAttribute("style", css);
    } else {
      element.removeAttribute("style");
    }
    previous = css || null;
    declarations = entries;
  };
  const normalize = (key: string) => key.startsWith("--") ? key : key.toLowerCase();
  const fromJsProperty = (key: string) => key.startsWith("--") ? key : key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
  const style = {
    get cssText(): string {
      return element.getAttribute("style") ?? "";
    },
    set cssText(value: string) {
      write(parseDeclarations(String(value)));
    },
    getPropertyValue(property: string): string {
      return read().get(normalize(String(property)))?.value ?? "";
    },
    getPropertyPriority(property: string): string {
      return read().get(normalize(String(property)))?.priority ?? "";
    },
    setProperty(property: string, value: string | null, priority = ""): void {
      const key = normalize(String(property));
      const text = value == null ? "" : String(value).trim();
      if (!text) {
        style.removeProperty(key);
        return;
      }
      const rank = priority == null ? "" : String(priority).toLowerCase();
      if (!cssProperty.test(key) || (rank !== "" && rank !== "important")) {
        return;
      }
      const parsed = parseDeclarations(`${key}: ${text}`).get(key);
      if (parsed?.value !== text || parsed.priority) {
        return;
      }
      const entries = read();
      if (entries.get(key)?.value !== text || entries.get(key)?.priority !== rank) {
        entries.set(key, { value: text, priority: rank });
        write(entries);
      }
    },
    removeProperty(property: string): string {
      const key = normalize(String(property));
      const entries = read();
      const value = entries.get(key)?.value ?? "";
      if (entries.delete(key)) {
        write(entries);
      }
      return value;
    },
  };
  return new Proxy(style, {
    get(target, key, receiver) {
      if (typeof key === "string" && !Object.hasOwn(target, key)) {
        return target.getPropertyValue(fromJsProperty(key));
      }
      return Reflect.get(target, key, receiver);
    },
    set(target, key, value, receiver) {
      if (typeof key === "string" && !Object.hasOwn(target, key)) {
        target.setProperty(fromJsProperty(key), value == null ? null : String(value));
        return true;
      }
      return key === "cssText" && Reflect.set(target, key, value, receiver);
    },
    deleteProperty(target, key) {
      if (typeof key !== "string" || Object.hasOwn(target, key)) {
        return false;
      }
      target.removeProperty(fromJsProperty(key));
      return true;
    },
  }) as typeof style & Record<string, any>;
}
