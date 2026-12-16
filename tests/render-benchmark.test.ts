import { describe, test } from "bun:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Document } from "node-web-session/source";
import { renderCounter } from "../benchmarks/counter.mjs";
import { formatReport } from "../benchmarks/report.mjs";
import { measureGroup } from "../benchmarks/sampling.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const libraries = [
  "noderuntime",
  "happy-dom",
  "jsdom",
  "linkedom",
  "playwright",
  "puppeteer",
  "react-dom-server",
  "vue-ssr"
];
const scenarios = ["first-render", "interactivity"];
const phases = ["cold", "warm"];
const resultsPath = join("benchmarks", "RESULTS.md");

type CliResult = { code: number | null; stdout: string; stderr: string };
type BenchmarkRow = {
  library: string;
  scenario: string;
  phase: string;
  status?: string;
  reason?: string;
  html?: unknown;
  timings?: { against: string | null; samplesMs: number[]; medianMs: number; opsPerSecond?: number }[];
};
type Comparison = { scenario: string; phase: string; a: string; b: string; wgm: number; pairs: { aMs: number; bMs: number }[] };

function runCli({ args, directory = cwd, path = process.env.PATH }: { args: string[]; directory?: string; path?: string }): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const node = Bun.which("node");
    assert.ok(node, "Node.js is required to run the benchmark CLI");
    // Do not inherit the host's browser executable, Node preloads, or browser launch options.
    const child = spawn(node, ["benchmarks/render.mjs", ...args], {
      cwd: directory,
      env: { PATH: path },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function parseReport({ result, code, mode }: { result: CliResult; code: number; mode: "check" | "list" | "measure" }) {
  assert.equal(result.code, code, `stdout: ${result.stdout}\nstderr: ${result.stderr}`);
  const report = JSON.parse(result.stdout) as { mode: string; rows: BenchmarkRow[]; comparisons?: Comparison[] };
  assert.equal(report.mode, mode);
  assert.ok(Array.isArray(report.rows), "stdout must report the selected rows");
  return report;
}

const cellKey = ({ library, scenario, phase }: BenchmarkRow) => `${library}/${scenario}/${phase}`;

async function withReportWorkspace<T>(check: (directory: string) => Promise<T>): Promise<T> {
  const tmp = join(cwd, "tmp");
  await mkdir(tmp, { recursive: true });
  const directory = await mkdtemp(join(tmp, "render-report-"));
  try {
    // Keep package resolution intact while isolating outputs relative to both cwd and the runner.
    const benchmarks = join(cwd, "benchmarks");
    await cp(benchmarks, join(directory, "benchmarks"), {
      recursive: true,
      filter: (source) => source !== join(benchmarks, "results") && source.toLowerCase() !== join(cwd, resultsPath).toLowerCase()
    });
    return await check(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function markdownFiles(directory: string) {
  const paths = (await readdir(directory, { recursive: true })).filter((path) => /\.md$/i.test(path)).sort();
  return new Map(await Promise.all(paths.map(async (path) => [path, await readFile(join(directory, path), "utf8")] as const)));
}

async function runWithoutPublishing({ args, mode }: { args: string[]; mode: "check" | "list" }) {
  return withReportWorkspace(async (directory) => {
    const before = await markdownFiles(directory);
    const report = parseReport({ result: await runCli({ args, directory }), code: 0, mode });
    assert.deepEqual(await markdownFiles(directory), before, `${mode} must not publish measurement results`);
    return report;
  });
}

async function generatedReport({ directory, before }: { directory: string; before: Map<string, string> }) {
  const after = await markdownFiles(directory);
  const markdown = after.get(resultsPath);
  assert.ok(markdown, "measure must write the report to benchmarks/RESULTS.md");
  after.delete(resultsPath);
  assert.deepEqual(after, before, "measure must leave other Markdown files unchanged and create no other reports");
  assert.doesNotMatch(markdown, /\bclick(?:-|\s*\+\s*)update\b/i, "live reports must use the new scenario name");
  return markdown;
}

function displaysNumber({ text, expected }: { text: string; expected: number }) {
  return Array.from(text.matchAll(/(?<![\w.-])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?(?![\d.])/gi)).some(([token]) => {
    const value = Number(token.replaceAll(",", ""));
    const [mantissa, exponent = "0"] = token.toLowerCase().split("e");
    const places = mantissa.split(".")[1]?.length ?? 0;
    return value > 0 && Math.abs(value - expected) <= 0.500001 * 10 ** (Number(exponent) - places);
  });
}

function resultRows({ markdown, scenario, phase }: { markdown: string; scenario: string; phase: string }) {
  const section = markdown.split(/^#{1,6}[ \t]+/m).find((part) =>
    part.split(/\r?\n/, 1)[0].trim().toLowerCase().replace("first render", "first-render") === `${scenario} / ${phase}`);
  return (section ?? "").split(/\r?\n/).filter((line) => /^\| [a-z][a-z-]+ \|/.test(line))
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
}

function summaryRows(markdown: string) {
  const options = new Map(libraries.map((library) => [library.replaceAll("-", ""), library]));
  const rows: { library: string; score: string; firstRenderRate: string; interactivityRate: string }[] = [];
  let heading = "";
  let scoreColumn = -1;
  let firstRenderColumn = -1;
  let interactivityColumn = -1;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) {
      heading = line;
    }
    if (!line.trimStart().startsWith("|")) {
      scoreColumn = -1;
      continue;
    }

    const cells = line.trim().split("|").slice(1, -1).map((cell) => cell.trim());
    if (scoreColumn < 0) {
      const isWgm = /\bWGM\b|weighted geometric mean/i;
      const isGlobal = /\b(?:global|overall|consolidat\w*|summary)\b/i;
      scoreColumn = cells.findIndex((cell) => isWgm.test(cell) && isGlobal.test(cell));
      if (scoreColumn < 0 && isGlobal.test(heading)) {
        scoreColumn = cells.findIndex((cell) => isWgm.test(cell));
      }
      if (scoreColumn >= 0) {
        const isRate = /\b(?:ops\s*\/\s*s|(?:ops|operations)\s+per\s+second)\b/i;
        firstRenderColumn = cells.findIndex((cell) => /\bfirst[ -]render\b/i.test(cell) && isRate.test(cell));
        interactivityColumn = cells.findIndex((cell) => /\binteractivity\b/i.test(cell) && isRate.test(cell));
        assert.ok(firstRenderColumn >= 0 && interactivityColumn >= 0 && firstRenderColumn !== interactivityColumn,
          "the summary must distinguish first-render and interactivity rates in operations per second");
      }
      continue;
    }
    const library = cells.map((cell) => options.get(cell.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").toLowerCase().replace(/[^a-z0-9]/g, "")))
      .find(Boolean);
    if (library) {
      const score = cells[scoreColumn];
      assert.ok(typeof score === "string", `${library} is missing its global WGM cell`);
      const firstRenderRate = cells[firstRenderColumn];
      const interactivityRate = cells[interactivityColumn];
      assert.ok(typeof firstRenderRate === "string" && typeof interactivityRate === "string", `${library} is missing its rate cells`);
      rows.push({ library, score: score.replace(/[*`×]/g, "").trim(), firstRenderRate, interactivityRate });
    }
  }
  return rows;
}

describe("render benchmark CLI contract", () => {
  const invalidArguments: [string, string[]][] = [
    ["unknown library", ["--list", "--library", "not-a-library"]],
    ["unknown scenario", ["--list", "--scenario", "not-a-scenario"]],
    ["retired interactivity scenario name", ["--list", "--scenario", "click-update"]],
    ["unknown phase", ["--list", "--phase", "not-a-phase"]],
    ["missing filter value", ["--list", "--library"]],
    ["mutually exclusive modes", ["--list", "--check", "--library", "react-dom-server", "--scenario", "interactivity"]]
  ];

  test.each(invalidArguments)("returns exit 2 for %s", async (_label, args) => {
    const result = await runCli({ args });
    assert.equal(result.code, 2, `stdout: ${result.stdout}\nstderr: ${result.stderr}`);
  });

  test.each([["react-dom-server"], ["vue-ssr"]])(
    "reports %s interactivity as unsupported in both phases",
    async (library) => {
      const scenario = "interactivity";
      const result = await runCli({ args: ["--check", "--library", library, "--scenario", scenario] });
      const { rows } = parseReport({ result, code: 1, mode: "check" });
      assert.deepEqual(rows.map(cellKey).sort(), phases.map((phase) => cellKey({ library, scenario, phase })).sort());
      for (const row of rows) {
        const cell = cellKey(row);
        assert.equal(row.status, "failed", cell);
        assert.equal(row.reason, "unsupported-scenario", cell);
        assert.ok(Object.hasOwn(row, "detail"), cell);
        assert.equal(Object.hasOwn(row, "html"), false, cell);
        assert.equal(Object.hasOwn(row, "timings"), false, cell);
      }
    }
  );

  test.each([["playwright"], ["puppeteer"]])("reports %s as blocked without a configured Chromium", async (library) => {
    const result = await runCli({ args: ["--check", "--library", library, "--scenario", "interactivity", "--phase", "warm"] });
    const { rows } = parseReport({ result, code: 1, mode: "check" });
    assert.deepEqual(rows.map(cellKey), [`${library}/interactivity/warm`]);
    const [row] = rows;
    assert.equal(row.status, "blocked");
    assert.equal(row.reason, "environment-unavailable");
    assert.ok(Object.hasOwn(row, "detail"));
    assert.equal(Object.hasOwn(row, "html"), false);
    assert.equal(Object.hasOwn(row, "timings"), false);
  });

  test("lists all 32 cells without presenting inventory as results", async () => {
    const { rows } = await runWithoutPublishing({ args: ["--list"], mode: "list" });
    const expected = libraries.flatMap((library) =>
      scenarios.flatMap((scenario) => phases.map((phase) => cellKey({ library, scenario, phase })))
    );
    assert.deepEqual(rows.map(cellKey).sort(), expected.sort());
    for (const row of rows) {
      for (const field of ["status", "reason", "detail", "html", "timings"]) {
        assert.equal(Object.hasOwn(row, field), false, `${cellKey(row)}: unexpected result field ${field}`);
      }
    }
  });

  test("intersects the library, scenario, and phase filters in list mode", async () => {
    const result = await runCli({ args: ["--list", "--library", "playwright", "--scenario", "interactivity", "--phase", "cold"] });
    const { rows } = parseReport({ result, code: 0, mode: "list" });
    assert.deepEqual(rows.map(cellKey), ["playwright/interactivity/cold"]);
  });

  test("checks warm NodeRuntime and returns the counter HTML for both scenarios without timings", async () => {
    const { rows } = await runWithoutPublishing({ args: ["--check", "--library", "noderuntime", "--phase", "warm"], mode: "check" });
    assert.deepEqual(rows.map(cellKey).sort(), ["noderuntime/first-render/warm", "noderuntime/interactivity/warm"]);
    for (const row of rows) {
      const cell = cellKey(row);
      assert.equal(row.status, "ok", cell);
      assert.equal(Object.hasOwn(row, "timings"), false, cell);
      assert.ok(typeof row.html === "string", cell);

      const fragment = new Document().createElement("div");
      fragment.innerHTML = row.html;
      assert.equal(fragment.children.length, 1, cell);
      const root = fragment.firstElementChild;
      assert.ok(root, cell);
      assert.equal(root.getAttribute("id"), "app", cell);
      const buttons = root.querySelectorAll("button");
      const outputs = root.querySelectorAll("output");
      assert.equal(buttons.length, 1, cell);
      assert.equal(buttons[0].getAttribute("type"), "button", cell);
      assert.equal(outputs.length, 1, cell);
      assert.equal(outputs[0].textContent.trim(), row.scenario === "first-render" ? "0" : "1", cell);
    }
  });
});

describe("render benchmark automatic results", () => {
  test("replaces the fixed Markdown result for unsupported runs when the GPU model cannot be detected", async () => {
    await withReportWorkspace(async (directory) => {
      const before = await markdownFiles(directory);
      const result = await runCli({
        args: ["--library", "react-dom-server", "--scenario", "interactivity", "--phase", "warm"],
        directory,
        path: directory
      });
      const { rows: [row], comparisons } = parseReport({ result, code: 1, mode: "measure" });
      assert.equal(row.status, "failed");
      assert.equal(row.reason, "unsupported-scenario");
      assert.ok(!Object.hasOwn(row, "timings"));
      assert.deepEqual(comparisons, []);

      const markdown = await generatedReport({ directory, before });
      assert.match(markdown, /\bGPU\b[^\r\n]*(?:no detect|no disponible|unavailable|not detected)/iu);
      assert.match(markdown, /react-dom-server[^\r\n]*unsupported-scenario/);
      const group = { scenario: "interactivity", phase: "warm" };
      const [outcome] = resultRows({ markdown, ...group });
      assert.ok(outcome);
      assert.equal(outcome[0], "react-dom-server");
      assert.doesNotMatch(outcome.slice(2).join(" "), /\d/, "an unsupported route cannot become the WGM base");
      const summary = summaryRows(markdown);
      assert.deepEqual(summary.map(({ library }) => library), [row.library]);
      assert.doesNotMatch(summary[0].score, /\d/, "without measurements there is no global WGM");
      assert.doesNotMatch(summary[0].firstRenderRate, /\d|\b(?:NaN|Infinity)\b/i, "first render was not selected");
      assert.doesNotMatch(summary[0].interactivityRate, /\d|\b(?:NaN|Infinity)\b/i, "unsupported interactivity has no rate");

      const next = await runCli({
        args: ["--library", "vue-ssr", "--scenario", "interactivity", "--phase", "warm"],
        directory,
        path: directory
      });
      assert.equal(parseReport({ result: next, code: 1, mode: "measure" }).rows[0].status, "failed");
      const replacement = await generatedReport({ directory, before });
      assert.match(replacement, /vue-ssr[^\r\n]*unsupported-scenario/);
      assert.ok(!resultRows({ markdown: replacement, ...group }).some(([library]) => library === "react-dom-server"));
      assert.ok(!summaryRows(replacement).some(({ library }) => library === "react-dom-server"), "the prior run cannot leak into the replacement summary");
    });
  });

  test("publishes the measured duration and rate without fabricating an unpaired comparison", async () => {
    await withReportWorkspace(async (directory) => {
      const before = await markdownFiles(directory);
      const result = await runCli({ args: ["--library", "linkedom", "--scenario", "first-render", "--phase", "warm"], directory });
      const { rows: [row], comparisons } = parseReport({ result, code: 0, mode: "measure" });
      assert.equal(row.library, "linkedom");
      assert.equal(row.status, "ok");
      assert.deepEqual(comparisons, []);
      const [series] = row.timings ?? [];
      assert.ok(series);
      assert.equal(series.against, null);
      assert.equal(series.samplesMs.length, 20);
      assert.equal(series.opsPerSecond, 1_000 / series.medianMs, "stdout must publish the rate alongside the median");

      const markdown = await generatedReport({ directory, before });
      assert.match(markdown, /\bms\b/i);
      assert.match(markdown, /\bops\s*\/\s*s\b|(?:operations|operaciones)\s+(?:per|por)\s+(?:second|segundo)/i);
      const [[library, , median, rate, score]] = resultRows({ markdown, scenario: "first-render", phase: "warm" });
      assert.equal(library, row.library);
      assert.ok(displaysNumber({ text: median, expected: series.medianMs }), "measured median in ms");
      assert.ok(displaysNumber({ text: rate, expected: 1_000 / series.medianMs }), "rate for the same measured duration");
      assert.equal(score, "1.000", "a sole measured option is the base without publishing a paired comparison in JSON");
      const summary = summaryRows(markdown);
      assert.deepEqual(summary.map(({ library }) => library), [row.library]);
      assert.doesNotMatch(summary[0].score, /\d/, "a cell's self-comparison is not paired evidence for a global ranking");
      assert.doesNotMatch(summary[0].interactivityRate, /\d|\b(?:NaN|Infinity)\b/i, "a first-render run cannot supply an interactivity rate");
      assert.ok(displaysNumber({ text: summary[0].firstRenderRate, expected: 1_000 / series.medianMs }), "the only selected first-render phase supplies the summary rate");
    });
  });

});

test("publishes the same historical rates and global WGM in both benchmark documentation locations", async () => {
  const [benchmark, main] = await Promise.all([
    readFile(join(cwd, "benchmarks", "README.md"), "utf8"),
    readFile(join(cwd, "README.md"), "utf8")
  ]);
  const sections = main.split(/^#{2,3}[ \t]+/m);
  const ssrIndex = sections.findIndex((section) => /^SSR comparison\s*$/im.test(section.split(/\r?\n/, 1)[0]));
  assert.ok(ssrIndex >= 0, "the main README must retain SSR comparison");
  const summarySection = sections[ssrIndex + 1] ?? "";
  const summary = summaryRows(`## ${summarySection}`);
  assert.deepEqual(summary.map(({ library }) => library).sort(), [...libraries].sort());
  const ranked = summary.filter(({ score }) => /\d/.test(score));
  assert.ok(ranked.length > 1, "the historical campaign has comparable global results");
  assert.equal(ranked[0].score, "1.000", "the historical table must publish its normalized base first");
  for (let index = 1; index < ranked.length; index++) {
    assert.ok(Number(ranked[index - 1].score) <= Number(ranked[index].score), "the historical table must rank fastest first");
  }
  const recorded = summaryRows(benchmark);
  assert.deepEqual(summary.map(({ library }) => library), recorded.map(({ library }) => library), "both READMEs must present the same historical order");
  for (const [index, { library, score, firstRenderRate, interactivityRate }] of summary.entries()) {
    const other = recorded[index];
    if (/\d/.test(score) || /\d/.test(other.score)) {
      assert.ok(Number.isFinite(Number(score)) && Number(score) >= 1, `${library} must have a valid WGM`);
      assert.equal(Number(score), Number(other.score), `${library} must have the same historical WGM in both READMEs`);
    }
    const firstRender = Number(firstRenderRate.replaceAll(",", ""));
    assert.ok(Number.isFinite(firstRender) && firstRender > 0, `${library} measured first render in the historical campaign`);
    assert.equal(firstRender, Number(other.firstRenderRate.replaceAll(",", "")), `${library} historical first-render rate`);
    if (library === "react-dom-server" || library === "vue-ssr") {
      assert.doesNotMatch(`${interactivityRate} ${other.interactivityRate}`, /\d|\b(?:NaN|Infinity)\b/i, `${library} never measured interactivity`);
    } else {
      const interactivity = Number(interactivityRate.replaceAll(",", ""));
      assert.ok(Number.isFinite(interactivity) && interactivity > 0, `${library} measured interactivity in the historical campaign`);
      assert.equal(interactivity, Number(other.interactivityRate.replaceAll(",", "")), `${library} historical interactivity rate`);
    }
  }

  const note = summarySection.split(/\r?\n\s*\r?\n/).find((paragraph) =>
    /react[ -]dom[ -]server/i.test(paragraph) && /vue[ -]ssr/i.test(paragraph) &&
    /(?:first|initial)[ -]render/i.test(paragraph) && /\binteract\w*\b/i.test(paragraph) &&
    /\b(?:only|unsupported|not|without|unable|no|neither|limited)\b/i.test(paragraph));
  assert.ok(note, "the section must explain the first-render-only coverage for both SSR options");
});

describe("render benchmark measure report", () => {
  test.each([
    { library: "noderuntime", status: "failed", reason: "render-error", validAgainst: null },
    { library: "noderuntime", status: "blocked", reason: "environment-unavailable", validAgainst: null },
    { library: "jsdom", status: "failed", reason: "render-error", validAgainst: "noderuntime" }
  ])("reports $library as $status after an earlier valid contrast", async ({ library, status, reason, validAgainst }) => {
    const rows: BenchmarkRow[] = ["noderuntime", "happy-dom", "jsdom"].map((library) => ({
      library,
      scenario: "first-render",
      phase: "warm"
    }));
    const group = rows.map((row) => ({
      row,
      open() {
        const { body: surface } = new Document();
        return {
          request: () => ({
            render: () => renderCounter({ surface, scenario: row.scenario }),
            close: () => { surface.textContent = ""; }
          })
        };
      },
      verify({ html }: { html: string }) {
        const fragment = new Document().createElement("div");
        fragment.innerHTML = html;
        assert.equal(fragment.querySelector("#app output")?.textContent, "0");
        return html;
      }
    }));

    let targetCalls = 0;
    // Supply deterministic readings at the Buffalo Bench boundary. The sampler and its report are real.
    class FixtureBenchmark {
      cycles = 0;
      times: number[] = [];
      error?: Error;

      constructor(readonly library: string, readonly options: { fn: () => unknown }) {}

      async run() {
        const targetFails = this.library === library && ++targetCalls > (library === "noderuntime" ? 20 : 0);
        if (targetFails && status === "failed") {
          this.error = new Error("sample could not be recorded");
          return;
        }
        await this.options.fn();
        this.cycles = 1;
        this.times = [targetFails ? 0 : 1];
      }
    }

    const comparisons: unknown[] = [];
    const events: { library: string; status?: string; reason?: string }[] = [];
    await measureGroup({ group, Benchmark: FixtureBenchmark, comparisons, events });
    const { json, exitCode } = formatReport({ mode: "measure", rows, comparisons, events });
    const report = JSON.parse(json) as { rows: BenchmarkRow[]; comparisons: { a: string; b: string }[]; events: typeof events };
    const rejected = report.rows.find((row) => row.library === library);
    assert.ok(rejected);
    assert.equal(exitCode, 1, "one rejected cell must make the process exit unsuccessfully");
    assert.equal(rejected.status, status);
    assert.equal(rejected.reason, reason);
    assert.ok(!Object.hasOwn(rejected, "html"));
    assert.ok(!Object.hasOwn(rejected, "timings"));
    assert.ok(report.events.some((event) => event.library === library && event.status === status && event.reason === reason));
    assert.deepEqual(report.comparisons.map(({ a, b }) => [a, b]), validAgainst === null ? [] : [["noderuntime", "happy-dom"]]);
    for (const row of report.rows.filter((row) => row !== rejected)) {
      assert.equal(row.status, "ok", row.library);
      const against = row.library === "noderuntime" ? "happy-dom" : validAgainst;
      assert.deepEqual(row.timings?.map(({ against, samplesMs }) => [against, samplesMs.length]), [[against, 20]]);
    }
  });
});
