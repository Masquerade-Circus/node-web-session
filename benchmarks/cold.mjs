import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { BenchmarkFailure, failureResult, openHost, withDeadline } from "./adapters.mjs";

const worker = fileURLToPath(new URL("./cold.mjs", import.meta.url));
const transient = new Set(["EAGAIN", "EMFILE", "ENFILE", "ENOMEM"]);
const browserGraceMs = 35_000;

// This file is also the isolated entry point for each cold request.
if (typeof process.send === "function" && process.argv[1] === worker) {
  const release = new Promise((resolve) => {
    process.once("disconnect", resolve);
    process.once("message", resolve);
  });
  const [library, scenario] = process.argv.slice(2);
  let host;
  try {
    host = await openHost({ library, executablePath: process.env.BENCH_BROWSER_EXECUTABLE });
    const result = await host.render(scenario);
    if (process.connected) {
      process.send({ result });
    }
  } catch (error) {
    if (process.connected) {
      process.send({ failure: { ...failureResult(error), retryable: error?.retryable } });
    }
  } finally {
    await release;
    try {
      if (process.connected && host?.browserVersion) {
        const browserVersion = await host.browserVersion();
        if (process.connected) {
          process.send({ browserVersion });
        }
      }
    } finally {
      await host?.close?.();
      if (process.connected) {
        process.disconnect();
      }
    }
  }
}

export function coldRequest({ row, executablePath, environment }) {
  let child;
  let childError;
  let finished;
  let result;
  return {
    render: async () => {
      const { library, scenario } = row;
      child = fork(worker, [library, scenario], {
        env: executablePath ? { ...process.env, BENCH_BROWSER_EXECUTABLE: executablePath } : process.env,
        execArgv: [],
        stdio: ["ignore", 2, 2, "ipc"]
      });
      // Await close (not exit) so all IPC metadata can arrive before the next sample starts.
      child.on("error", (error) => { childError = error; });
      finished = new Promise((resolve) => child.once("close", (code, signal) => resolve({ code, signal })));
      child.on("message", (message) => {
        if (typeof message?.browserVersion === "string") {
          environment.browser.versions[library] = message.browserVersion;
        }
      });
      const events = new AbortController();
      try {
        const message = await withDeadline({
          run: () => Promise.race([
            once(child, "message", { signal: events.signal }).then(([message]) => message),
            finished.then(({ code, signal }) => {
              throw new BenchmarkFailure({ reason: "render-error", detail: `Cold worker exited before returning HTML (${signal ?? code})` });
            })
          ]),
          milliseconds: 90_000,
          detail: "Cold worker did not return the counter HTML"
        });
        if (message.failure) {
          throw new BenchmarkFailure(message.failure);
        }
        result = message.result;
        return result;
      } catch (error) {
        if (typeof error.syscall === "string" && error.syscall.startsWith("spawn")) {
          throw new BenchmarkFailure({ reason: "environment-unavailable", detail: error.message, retryable: transient.has(error.code) });
        }
        throw error;
      } finally {
        events.abort();
      }
    },
    close: async () => {
      if (!child) {
        return;
      }
      if (child.connected) {
        child.send("release", (error) => {
          if (error && child.connected) {
            child.disconnect();
          }
        });
      }
      let outcome;
      try {
        outcome = await withDeadline({ run: () => finished, milliseconds: browserGraceMs, detail: "Cold worker did not exit after cleanup" });
      } catch (error) {
        child.kill("SIGKILL");
        await finished;
        throw error;
      }
      if (result && outcome.code !== 0) {
        throw new BenchmarkFailure({
          reason: "render-error",
          detail: `Cold worker cleanup failed (${childError?.message ?? outcome.signal ?? outcome.code})`
        });
      }
    }
  };
}
