import { describe, expect, test as it } from "bun:test";
import { NodeRuntime, ServerStorage } from "node-web-session/source";

describe("ServerStorage parity", () => {
  it("forwards a synchronous throw and restores access to unscoped storage", () => {
    const storage = new ServerStorage();
    storage.setItem("request", "outside");
    const failure = new Error("sync callback failed");

    expect(() =>
      NodeRuntime.run(() => {
        storage.setItem("request", "inside");
        throw failure;
      }),
    ).toThrow(failure);
    expect(storage.getItem("request")).toBe("outside");
    expect(storage.isContextActive()).toBe(false);
  });

  it("forwards a rejected callback promise without committing its scoped write", async () => {
    const storage = new ServerStorage();
    const failure = new Error("async callback failed");

    const result = NodeRuntime.run(async () => {
      storage.setItem("request", "inside");
      await Promise.resolve();
      throw failure;
    });

    await expect(result).rejects.toBe(failure);
    expect(storage.getItem("request")).toBeNull();
  });

  it("returns callback values and keeps storage active after an await", async () => {
    const storage = new ServerStorage();
    expect(NodeRuntime.run(() => "sync-result")).toBe("sync-result");

    const result = NodeRuntime.run(async () => {
      expect(ServerStorage.isContextActive()).toBe(true);
      storage.setItem("request", "async-scope");
      await Promise.resolve();
      expect(storage.isContextActive()).toBe(true);
      return storage.getItem("request");
    });

    await expect(result).resolves.toBe("async-scope");
    expect(storage.getItem("request")).toBeNull();
  });

  it("isolates both the storage instances and overlapping run scopes from fallback data", async () => {
    const storage = new ServerStorage();
    const sibling = new ServerStorage();
    const gate = Promise.withResolvers<void>();
    storage.setItem("request", "outside");

    const runRequest = (request: string) =>
      NodeRuntime.run(async () => {
        expect(storage.getItem("request")).toBeNull();
        storage.setItem("request", request);
        await gate.promise;
        expect(sibling.getItem("request")).toBeNull();
        return storage.getItem("request");
      });

    const results = Promise.all([runRequest("left"), runRequest("right")]);
    const outside = storage.getItem("request");
    gate.resolve();
    await expect(results).resolves.toEqual(["left", "right"]);
    expect(outside).toBe("outside");
    expect(storage.getItem("request")).toBe("outside");
  });

  it("supports storage reads, enumeration, removal and clearing", () => {
    const storage = new ServerStorage();
    expect(storage.getItem("missing")).toBeNull();
    expect(storage.key(0)).toBeNull();
    storage.setItem("first", "one");
    storage.setItem("second", "two");
    expect(storage.length).toBe(2);
    expect(storage.key(0)).toBe("first");
    expect(storage.key(1)).toBe("second");

    storage.removeItem("first");
    expect(storage.getItem("first")).toBeNull();
    expect(storage.key(0)).toBe("second");
    storage.clear();
    expect(storage.length).toBe(0);
    expect(storage.getItem("second")).toBeNull();
  });
});
