import { parseArgs } from "node:util";
import {
  BenchmarkFailure, browserOptions, configuredChromium, failureResult, installedVersions, libraries, openHost
} from "./adapters.mjs";
import { coldRequest } from "./cold.mjs";
import { formatReport, writeMarkdownReport } from "./report.mjs";
import { measureGroup } from "./sampling.mjs";

const dimensions = {
  library: Object.keys(libraries),
  scenario: ["first-render", "interactivity"],
  phase: ["cold", "warm"]
};

function selectCells(args) {
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      list: { type: "boolean" },
      check: { type: "boolean" },
      library: { type: "string" },
      scenario: { type: "string" },
      phase: { type: "string" }
    }
  });
  if (tokens.some(({ kind }) => kind !== "option")) {
    throw new Error("Expected named options only");
  }
  if (new Set(tokens.map(({ name }) => name)).size !== tokens.length) {
    throw new Error("Options must not be repeated");
  }
  if (values.list && values.check) {
    throw new Error("--list and --check are mutually exclusive");
  }
  const [libraryIds, scenarios, phases] = Object.entries(dimensions).map(([key, allowed]) => {
    if (!Object.hasOwn(values, key)) {
      return allowed;
    }
    if (!allowed.includes(values[key])) {
      throw new Error(`Invalid --${key}. Expected ${allowed.join(", ")}`);
    }
    return [values[key]];
  });
  return {
    mode: values.list ? "list" : values.check ? "check" : "measure",
    rows: libraryIds.flatMap((library) => scenarios.flatMap((scenario) => phases.map((phase) => ({ library, scenario, phase }))))
  };
}

function verifyHtml({ output, scenario, Document }) {
  if (typeof output?.html !== "string") {
    throw new BenchmarkFailure({ reason: "invalid-output", detail: output?.invalid ?? "The route did not return HTML" });
  }
  const fragment = new Document().createElement("div");
  fragment.innerHTML = output.html;
  const root = fragment.firstElementChild;
  const buttons = root?.querySelectorAll("button");
  const outputs = root?.querySelectorAll("output");
  const expected = scenario === "interactivity" ? "1" : "0";
  if (fragment.children.length !== 1 || root?.id !== "app" || buttons?.length !== 1 ||
      buttons[0].getAttribute("type") !== "button" || outputs?.length !== 1 || outputs[0].textContent.trim() !== expected) {
    throw new BenchmarkFailure({ reason: "invalid-output", detail: `Expected a single #app counter with a button and output ${expected}` });
  }
  return output.html;
}

async function createCell({ row, environment, loadOracle }) {
  const { library, scenario, phase } = row;
  const { modules, browser, initialOnly } = libraries[library];
  if (initialOnly && scenario === "interactivity") {
    throw new BenchmarkFailure({ reason: "unsupported-scenario", detail: "The server renderer has no mounted client DOM to receive a click" });
  }
  const executablePath = browser ? await configuredChromium() : null;
  const versions = await installedVersions(modules);
  const { Document } = await loadOracle();
  Object.assign(environment.versions, versions);
  if (browser) {
    environment.browser.executablePath = executablePath;
  }

  return {
    row,
    async open() {
      if (phase === "cold") {
        return { request: () => coldRequest({ row, executablePath, environment }) };
      }
      const host = await openHost({ library, executablePath });
      try {
        if (host.browserVersion) {
          environment.browser.versions[library] = await host.browserVersion();
        }
      } catch (error) {
        await host.close();
        throw new BenchmarkFailure({ reason: "environment-unavailable", detail: `Could not read Chromium version: ${error.message}` });
      }
      return {
        request: () => ({ render: () => host.render(scenario), close: host.reset }),
        close: host.close
      };
    },
    verify: (output) => verifyHtml({ output, scenario, Document })
  };
}

async function checkCell(cell) {
  const session = await cell.open();
  try {
    const request = session.request();
    try {
      return cell.verify(await request.render());
    } finally {
      await request.close?.();
    }
  } finally {
    await session.close?.();
  }
}

async function main() {
  const report = selectCells(process.argv.slice(2));
  if (report.mode === "list") {
    return report;
  }

  const environment = {
    node: process.version,
    platform: process.platform,
    architecture: process.arch,
    nodeEnv: process.env.NODE_ENV ?? null,
    versions: {},
    browser: { configuration: browserOptions, versions: {} }
  };
  let oracle;
  const loadOracle = () => oracle ??= import("node-web-session").catch((error) => {
    throw new BenchmarkFailure({ reason: "environment-unavailable", detail: `Build the NodeRuntime ESM entry to validate HTML: ${error.message}` });
  });
  const groups = new Map();
  for (const row of report.rows) {
    try {
      const cell = await createCell({ row, environment, loadOracle });
      if (report.mode === "check") {
        Object.assign(row, { status: "ok", html: await checkCell(cell) });
      } else {
        const key = `${row.scenario}/${row.phase}`;
        if (!groups.has(key)) {
          groups.set(key, []);
        }
        groups.get(key).push(cell);
      }
    } catch (error) {
      Object.assign(row, failureResult(error));
    }
  }
  if (report.mode === "measure") {
    Object.assign(report, { environment, comparisons: [], events: [] });
    if (groups.size) {
      let Benchmark;
      try {
        Object.assign(environment.versions, await installedVersions(["buffalo-bench"]));
        ({ Benchmark } = await import("buffalo-bench"));
      } catch (error) {
        for (const group of groups.values()) {
          for (const { row } of group) {
            Object.assign(row, failureResult(new BenchmarkFailure({ reason: "environment-unavailable", detail: `Cannot load buffalo-bench: ${error.message}` })));
          }
        }
        return report;
      }
      for (const group of groups.values()) {
        await measureGroup({ group, Benchmark, comparisons: report.comparisons, events: report.events });
      }
    }
  }
  return report;
}

try {
  const { report, json, exitCode } = formatReport(await main());
  process.stdout.write(json);
  if (report.mode === "measure") {
    console.error(`Render benchmark results: ${await writeMarkdownReport(report)}`);
  }
  process.exitCode = exitCode;
} catch (error) {
  console.error(`Render benchmark: ${error.message}`);
  process.exitCode = 2;
}
