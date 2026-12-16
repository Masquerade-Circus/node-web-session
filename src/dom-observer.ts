import { AsyncResource } from "node:async_hooks";
import { Node } from "./dom";

interface MutationNodeList extends ReadonlyArray<Node> {
  item(index: number): Node | null;
}

export interface MutationRecord {
  readonly type: "attributes" | "characterData" | "childList";
  readonly target: Node;
  readonly addedNodes: MutationNodeList;
  readonly removedNodes: MutationNodeList;
  readonly previousSibling: Node | null;
  readonly nextSibling: Node | null;
  readonly attributeName: string | null;
  readonly attributeNamespace: string | null;
  readonly oldValue: string | null;
}

type Mutation = Pick<MutationRecord, "target" | "type"> &
  Partial<Pick<MutationRecord, "previousSibling" | "nextSibling" | "attributeName" | "attributeNamespace" | "oldValue">> & {
    addedNodes?: Node[];
    removedNodes?: Node[];
  };
type Registration = {
  observer: MutationObserver;
  options: MutationObserverInit;
  enqueue: (record: MutationRecord) => void;
  transientNodes: Set<Node>;
  schedule: () => void;
};

const registrations = new WeakMap<Node, Set<Registration>>();
const transient = new WeakMap<Node, Set<Registration>>();
// Unreachable registrations may leave this count high, never too low.
let registrationCount = 0;

function snapshot(nodes: readonly Node[] = []): MutationNodeList {
  const list = [...nodes];
  return Object.freeze(Object.defineProperty(list, "item", {
    value: (index: number) => list[index >>> 0] ?? null,
  })) as unknown as MutationNodeList;
}

const emptyNodes = snapshot();

export function queueMutation(mutation: Mutation): void {
  if (registrationCount === 0) {
    return;
  }
  const { target, type, attributeName = null, attributeNamespace = null, oldValue = null } = mutation;
  const interested = new Map<MutationObserver, { registration: Registration; includeOld: boolean }>();

  for (let ancestor: Node | null = target; ancestor; ancestor = ancestor.parentNode) {
    for (const entries of [registrations.get(ancestor), transient.get(ancestor)]) {
      if (!entries) {
        continue;
      }
      for (const registration of entries) {
        const { observer, options } = registration;
        if (ancestor !== target && !options.subtree) {
          continue;
        }
        // Keep observing removed descendants up to the next delivery, even without childList records.
        if (options.subtree && mutation.removedNodes?.length) {
          for (const node of mutation.removedNodes) {
            let entries = transient.get(node);
            if (!entries) {
              transient.set(node, (entries = new Set()));
            }
            entries.add(registration);
            registration.transientNodes.add(node);
          }
          registration.schedule();
        }
        if (!options[type] || (type === "attributes" && options.attributeFilter &&
          (attributeNamespace !== null || attributeName === null || !options.attributeFilter.includes(attributeName)))) {
          continue;
        }
        const includeOld = (type === "attributes" && Boolean(options.attributeOldValue)) ||
          (type === "characterData" && Boolean(options.characterDataOldValue));
        if (includeOld || !interested.has(observer)) {
          interested.set(observer, { registration, includeOld });
        }
      }
    }
  }

  for (const { registration, includeOld } of interested.values()) {
    registration.enqueue({
      type, target, attributeName, attributeNamespace,
      oldValue: includeOld ? oldValue : null,
      addedNodes: mutation.addedNodes?.length ? snapshot(mutation.addedNodes) : emptyNodes,
      removedNodes: mutation.removedNodes?.length ? snapshot(mutation.removedNodes) : emptyNodes,
      previousSibling: mutation.previousSibling ?? null,
      nextSibling: mutation.nextSibling ?? null,
    });
  }
}

function clearTransient(registration: Registration): void {
  for (const node of registration.transientNodes) {
    transient.get(node)?.delete(registration);
  }
  registration.transientNodes.clear();
}

export class MutationObserver {
  #targets = new Map<Node, Registration>();
  #records: MutationRecord[] = [];
  #scheduled = false;
  #callback: (records: MutationRecord[], observer: MutationObserver) => void;

  constructor(callback: (records: MutationRecord[], observer: MutationObserver) => void) {
    if (typeof callback !== "function") {
      throw new TypeError("MutationObserver requires a callback");
    }
    // Invoke app code in the async scope that created the observer, not the writer's scope.
    this.#callback = AsyncResource.bind(callback, "NodeRuntimeMutationObserver", this);
  }

  #schedule = (): void => {
    if (this.#scheduled) {
      return;
    }
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      const records = this.takeRecords();
      for (const registration of this.#targets.values()) {
        clearTransient(registration);
      }
      if (records.length) {
        this.#callback(records, this);
      }
    });
  };

  observe(target: Node, options: MutationObserverInit = {}): void {
    if (!(target instanceof Node)) {
      throw new TypeError("MutationObserver requires a DOM node");
    }
    const normalized = { ...options };
    if (options.attributeFilter != null) {
      normalized.attributeFilter = Array.from(options.attributeFilter, String);
    }
    normalized.attributes ??= options.attributeOldValue != null || options.attributeFilter != null;
    normalized.characterData ??= options.characterDataOldValue != null;
    if ((!normalized.attributes && !normalized.characterData && !normalized.childList) ||
        (!normalized.attributes && (normalized.attributeOldValue || normalized.attributeFilter)) ||
        (!normalized.characterData && normalized.characterDataOldValue)) {
      throw new TypeError("Select at least one mutation type and matching observation options");
    }
    const existing = this.#targets.get(target);
    if (existing) {
      clearTransient(existing);
      existing.options = normalized;
      return;
    }

    const registration: Registration = {
      observer: this,
      options: normalized,
      transientNodes: new Set(),
      schedule: this.#schedule,
      enqueue: (record) => {
        this.#records.push(record);
        this.#schedule();
      },
    };
    let entries = registrations.get(target);
    if (!entries) {
      registrations.set(target, (entries = new Set()));
    }
    entries.add(registration);
    this.#targets.set(target, registration);
    registrationCount++;
  }

  disconnect(): void {
    for (const [target, registration] of this.#targets) {
      registrations.get(target)?.delete(registration);
      clearTransient(registration);
    }
    registrationCount -= this.#targets.size;
    this.#targets.clear();
    this.#records = [];
  }

  takeRecords(): MutationRecord[] {
    const records = this.#records;
    this.#records = [];
    return records;
  }
}
