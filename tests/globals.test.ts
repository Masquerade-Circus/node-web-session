import { beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const env = { PATH: process.env.PATH };
const nodeHelp = execFileSync("node", ["--help"], { cwd, env, encoding: "utf8", timeout: 3000 });
const supportsNativeStorage = nodeHelp.includes("--localstorage-file");
const hasExperimentalStorageFlag = nodeHelp.includes("--experimental-webstorage");

describe("candidate app globals", () => {
  let runner: string;

  beforeAll(() => {
    const tmp = join(cwd, "tmp");
    mkdirSync(tmp, { recursive: true });
    const fixtureDir = mkdtempSync(join(tmp, "preact-"));
    runner = join(fixtureDir, "run-app.mjs");
    const options = { absWorkingDir: cwd, platform: "node", target: "node22" } as const;
    buildSync({ ...options, entryPoints: ["tests/fixtures/run-app.ts"], format: "esm", outfile: runner });
    copyFileSync(join(cwd, "tests/fixtures/import-runtime.mjs"), join(fixtureDir, "import-runtime.mjs"));
    buildSync({
      ...options,
      entryPoints: ["tests/fixtures/preact-app.tsx"],
      bundle: true,
      jsx: "automatic",
      format: "cjs",
      outfile: join(fixtureDir, "preact-app.cjs"),
    });
  });

  function runScenario({
    scenario,
    entry = "commonjs",
    withNativeStorage = false,
  }: { scenario: string; entry?: "commonjs" | "esm" | "umd"; withNativeStorage?: boolean }) {
    const flags: string[] = [];
    if (hasExperimentalStorageFlag) {
      flags.push(withNativeStorage ? "--experimental-webstorage" : "--no-experimental-webstorage");
    }
    if (withNativeStorage || (supportsNativeStorage && !hasExperimentalStorageFlag)) {
      flags.push(`--localstorage-file=${join(dirname(runner), `${scenario}-host-storage`)}`);
    }

    const output = execFileSync("node", [...flags, runner, scenario, entry, ...(withNativeStorage ? ["native"] : [])], {
      cwd,
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 3000,
    });
    expect(output.trim()).toBe(`checked ${scenario}`);
  }

  test.each([
    ["import-only", "leaves the browser and Web Storage unchanged on import"],
    ["no-base", "mounts in run without a base browser and does not leak session storage"],
    ["overlap", "keeps overlapping sessions isolated from each other and the active base browser"],
    ["observer-overlap", "delivers only the mounted session's mutations to its observer"],
    ["base", "mounts after explicit base activation and shares Web Storage between calls"],
    ["fetch-host", "keeps native fetch behavior outside a browser environment"],
    ["fetch-overlap", "uses each overlapping session's URL before falling back to the current shared URL"],
    ["fetch-absolute", "preserves absolute inputs and their request options"],
    ["fetch-session", "resolves relative inputs against the current URL of a standalone session"],
  ])("%s: %s", (scenario) => {
    runScenario({ scenario });
  });

  test.each([["esm"], ["umd"]] as const)("named constructors via %s match the active browser", (entry) => {
    runScenario({ scenario: "named-constructors", entry });
  });

  test.skipIf(!supportsNativeStorage)("native Web Storage: restores the host after a session without a base", () => {
    runScenario({ scenario: "no-base", withNativeStorage: true });
  });

  test.skipIf(!supportsNativeStorage)("native Web Storage: keeps host data separate from the active base", () => {
    runScenario({ scenario: "base", withNativeStorage: true });
  });
});
