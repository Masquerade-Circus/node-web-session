import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { cpus, release, totalmem, type } from "node:os";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

// Project display metrics after measurement so both outputs use the same series.
export function formatReport(matrix) {
  const report = matrix.mode === "measure" ? {
    ...matrix,
    rows: matrix.rows.map((row) => {
      if (row.status !== "ok") {
        return row;
      }
      const timings = row.timings.map((series) => {
        const opsPerSecond = 1_000 / series.medianMs;
        return positiveFinite(opsPerSecond) ? { ...series, opsPerSecond } : series;
      });
      return { ...row, timings };
    })
  } : matrix;
  const succeeded = report.mode === "list" || report.rows.every(({ status }) => status === "ok");
  return { report, json: `${JSON.stringify(report, null, 2)}\n`, exitCode: succeeded ? 0 : 1 };
}

const runProbe = promisify(execFile);

async function detectGpuModels() {
  const options = { encoding: "utf8", timeout: 3_000, windowsHide: true };
  try {
    if (process.platform === "linux") {
      const { stdout } = await runProbe("lspci", ["-mm", "-d", "::03xx"], options);
      return Array.from(stdout.matchAll(/^\S+\s+"[^"]*"\s+"([^"]+)"\s+"([^"]+)"/gm),
        ([, vendor, device]) => `${vendor} ${device}`);
    }
    if (process.platform === "darwin") {
      const { stdout } = await runProbe("system_profiler", ["SPDisplaysDataType", "-json"], options);
      const displays = JSON.parse(stdout).SPDisplaysDataType;
      return Array.isArray(displays) ? displays.map(({ sppci_model }) => sppci_model) : [];
    }
    if (process.platform === "win32") {
      const { stdout } = await runProbe("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_VideoController -ErrorAction Stop | Select-Object -ExpandProperty Name"
      ], options);
      return stdout.split(/\r?\n/);
    }
  } catch {
    // GPU discovery is best effort and does not change cell outcomes.
    return [];
  }
  return [];
}

const missing = "—";
const positiveFinite = (value) => Number.isFinite(value) && value > 0;
const displayNumber = (value) => positiveFinite(value) ? value.toPrecision(6) : missing;

function markdownText(value) {
  return String(value ?? missing)
    .replace(/[\r\n\t]+/g, " ")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/[\\|`*_\[\]~]/g, "\\$&");
}

function tableRow(cells) {
  return `| ${cells.map(markdownText).join(" | ")} |`;
}

function describeDevices(models) {
  return [...new Set(models.filter((model) => typeof model === "string").map((model) => model.trim()).filter(Boolean))].join(", ");
}

function rowMetrics(timings) {
  if (timings.length === 1) {
    const [{ medianMs, opsPerSecond }] = timings;
    return { medianMs, opsPerSecond };
  }
  const samples = timings.flatMap(({ samplesMs }) => samplesMs).sort((left, right) => left - right);
  const low = Math.floor((samples.length - 1) / 2);
  const high = Math.floor(samples.length / 2);
  const medianMs = (samples[low] + samples[high]) / 2;
  return { medianMs, opsPerSecond: 1_000 / medianMs };
}

function summarizeCell({ rows, comparisons }) {
  const measured = new Map(rows.filter(({ status, timings }) => status === "ok" && timings?.length > 0)
    .map(({ library, timings }) => [library, rowMetrics(timings)]));
  const scores = new Map();
  // The paired protocol has one shared A. Rescale its scores without re-pairing independent runs.
  for (const { a, b, wgm } of comparisons) {
    if (positiveFinite(wgm) && measured.has(a) && measured.has(b)) {
      scores.set(a, 1);
      scores.set(b, wgm);
    }
  }
  return { rows, measured, scores };
}

function appendGroup({ lines, key, cell }) {
  const { rows, measured } = cell;
  const scores = measured.size === 1 ? new Map([[measured.keys().next().value, 1]]) : cell.scores;
  const base = Math.max(0, ...scores.values());
  const ranked = rows.filter(({ library }) => scores.has(library))
    .sort((left, right) => scores.get(right.library) - scores.get(left.library) || left.library.localeCompare(right.library));
  const unranked = rows.filter(({ library }) => !scores.has(library));
  lines.push(`## ${key}`, "",
    "| Option | Route | Median (ms) | ops/s | Normalized WGM | Status |",
    "| --- | --- | ---: | ---: | ---: | --- |"
  );
  for (const { library, route, status, reason } of [...ranked, ...unranked]) {
    const score = scores.get(library);
    const wgm = positiveFinite(score) ? (score === base ? "1.000" : displayNumber(base / score)) : missing;
    const outcome = reason ? `${status} / ${reason}` : scores.has(library) ? status : `${status} / no valid contrast`;
    const metrics = measured.get(library);
    lines.push(tableRow([library, route, displayNumber(metrics?.medianMs), displayNumber(metrics?.opsPerSecond), wgm, outcome]));
  }
  lines.push("");
}

function appendGlobalSummary({ lines, rows, cells }) {
  const scope = [...cells.keys()];
  const summaries = [...Map.groupBy(rows, ({ library }) => library)].map(([library, optionRows]) => {
    const measuredPhases = [];
    const scores = [];
    const rates = { "first-render": [], interactivity: [] };
    for (const { scenario, phase } of optionRows) {
      const key = `${scenario} / ${phase}`;
      const cell = cells.get(key);
      if (cell.measured.has(library)) {
        measuredPhases.push(key);
        const { opsPerSecond } = cell.measured.get(library);
        if (positiveFinite(opsPerSecond)) {
          rates[scenario].push(opsPerSecond);
        }
      }
      if (cell.scores.has(library)) {
        scores.push(cell.scores.get(library));
      }
    }
    const meanLogScore = scores.length === scope.length
      ? scores.reduce((sum, score) => sum + Math.log(score), 0) / scope.length
      : null;
    let coverage = "No measurements";
    if (measuredPhases.length === scope.length) {
      coverage = scores.length === scope.length ? "Complete" : "All selected phases measured, paired evidence incomplete";
    } else if (measuredPhases.length > 0) {
      coverage = `Partial: ${measuredPhases.join(", ")}`;
    }
    const averages = Object.values(rates).map((values) => values.length > 0
      ? displayNumber(values.reduce((sum, value) => sum + value, 0) / values.length)
      : missing);
    return { library, averages, coverage, meanLogScore };
  });
  const eligible = summaries.filter(({ meanLogScore }) => Number.isFinite(meanLogScore));
  const ranked = eligible.length > 1
    ? eligible.sort((a, b) => b.meanLogScore - a.meanLogScore || a.library.localeCompare(b.library))
    : [];
  const rankedLibraries = new Set(ranked.map(({ library }) => library));
  const unranked = summaries.filter(({ library }) => !rankedLibraries.has(library));
  lines.push("## Consolidated benchmark results", "",
    `Selected scope: ${scope.map((cell) => `\`${cell}\``).join(", ")}.`, "",
    "**Average ops/s.** For each measured phase, the benchmark converts median latency to ops/s and averages the resulting rates across phases for each scenario. A dash means there is no measured rate for that scenario.", "",
    "**Coverage.** The global WGM includes options with paired A/B results in every selected scenario and phase. Options with partial coverage still show results for the cases they completed.", "",
    "The global WGM gives equal weight to each selected scenario and phase. It divides the highest eligible geometric mean of the paired scores by the option's geometric mean. Lower is faster, with `1.000` as the base. A ranking requires at least two options with complete coverage. Partial and unpaired results remain in the detailed tables.", "",
    "| Option | First render (avg ops/s) | Interactivity (avg ops/s) | Coverage | Global WGM |",
    "| --- | ---: | ---: | --- | ---: |"
  );
  for (const { library, averages, coverage, meanLogScore } of [...ranked, ...unranked]) {
    const wgm = rankedLibraries.has(library) ? Math.exp(ranked[0].meanLogScore - meanLogScore) : null;
    lines.push(tableRow([library, ...averages, coverage, wgm === 1 ? "1.000" : displayNumber(wgm)]));
  }
  lines.push("");
  if (ranked.length === 0) {
    lines.push("No global ranking is available for this selection.", "");
  }
}

// Translate archived scenario labels for display without changing the JSON or its pair data.
function reportScenario(row) {
  return row.scenario === "click-update" ? { ...row, scenario: "interactivity" } : row;
}

export function formatMarkdownReport({ report, host = null }) {
  const { environment } = report;
  const rows = report.rows.map(reportScenario);
  const comparisons = report.comparisons.map(reportScenario);
  const { node, platform, architecture, nodeEnv, versions, browser } = environment;
  const unrecorded = "Not recorded for this run";
  const ram = host?.ram;
  const ramText = positiveFinite(ram) ? `${(ram / 2 ** 30).toFixed(2)} GiB (${ram} bytes)` : (host ? "Unavailable" : unrecorded);
  const lines = ["# NodeRuntime render and interaction benchmark results", ""];
  if (host) {
    lines.push(`- Report date (UTC): ${host.reportedAt}`);
  }
  lines.push(
    `- CPU: ${host ? markdownText(host.cpu || "Not detected") : unrecorded}`,
    `- Operating system: ${markdownText(host ? `${host.os} (${platform}, ${architecture})` : `${platform} (${architecture}), release not recorded`)}`,
    `- System-reported total RAM: ${ramText}`,
    `- GPU: ${host ? markdownText(host.gpu || "Not detected in this environment") : unrecorded}`,
    `- Node.js: ${markdownText(node)}`,
    `- NODE_ENV: ${markdownText(nodeEnv ?? "Unset")}`
  );
  if (Object.keys(versions).length) {
    lines.push(`- Versions: ${markdownText(Object.entries(versions).map(([name, version]) => `${name} ${version}`).join(", "))}`);
  }
  if (Object.keys(browser.versions).length) {
    lines.push(`- Chromium: ${markdownText(JSON.stringify(browser.versions))}`,
      `- Chromium configuration: ${markdownText(JSON.stringify(browser.configuration))}`);
  }
  lines.push("", "Each option has one row per cell. If it has several series in that cell, the median pools their samples. Operations per second (ops/s) are `1000 / medianMs`.", "",
    "A cell's normalized weighted geometric mean (WGM) divides its best score by the option's score. A candidate's score is the geometric mean of its paired `A/B` latency ratios, with equal weights per pair. NodeRuntime is A and has a score of `1`. The fastest option shows `1.000`, and higher values indicate more slowdown. A sole measured option gets `1.000` in its cell by definition. With several measured options, an option without a valid contrast has no WGM.", "",
    "If an alternative is fastest, comparisons between alternatives use the shared NodeRuntime reference indirectly. The runner did not sample those alternatives as pairs. The JSON retains the original A/B contrasts, and ranking by WGM may differ from ranking by median.", "");

  const groups = Map.groupBy(rows, ({ scenario, phase }) => `${scenario} / ${phase}`);
  const contrastsByGroup = Map.groupBy(comparisons, ({ scenario, phase }) => `${scenario} / ${phase}`);
  const cells = new Map([...groups].map(([key, group]) => [key, summarizeCell({ rows: group, comparisons: contrastsByGroup.get(key) ?? [] })]));
  appendGlobalSummary({ lines, rows, cells });
  for (const [key, cell] of cells) {
    appendGroup({ lines, key, cell });
  }
  return lines.join("\n");
}

export async function writeMarkdownReport(report) {
  const host = {
    cpu: describeDevices(cpus().map(({ model }) => model)),
    gpu: describeDevices(await detectGpuModels()),
    os: `${type()} ${release()}`,
    ram: totalmem(),
    reportedAt: new Date().toISOString()
  };
  const destination = new URL("./RESULTS.md", import.meta.url);
  await writeFile(destination, formatMarkdownReport({ report, host }));
  return fileURLToPath(destination);
}
