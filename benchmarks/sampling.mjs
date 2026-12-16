import { BenchmarkFailure, failureResult, libraries } from "./adapters.mjs";

const samplesPerSeries = 20;
const warmupRequests = 3;
const maxAttempts = 3;

async function takeSample({ cell, session, Benchmark }) {
  const request = session.request();
  let output;
  let renderError;
  const run = () => {
    try {
      const result = request.render();
      if (typeof result?.then === "function") {
        return result.then((value) => { output = value; }, (error) => {
          renderError = error;
          throw error;
        });
      }
      output = result;
    } catch (error) {
      renderError = error;
      throw error;
    }
  };
  try {
    if (!Benchmark) {
      return { html: cell.verify(await request.render()) };
    }
    // In Buffalo Bench 3.0.0 the mandatory minimum sample runs once at a zero time budget.
    const sample = new Benchmark(cell.row.library, { maxTime: 0, minSamples: 1, fn: run });
    await sample.run();
    if (sample.error) {
      throw renderError ?? sample.error;
    }
    if (sample.cycles !== 1 || sample.times.length !== 1) {
      throw new Error(`Buffalo Bench recorded ${sample.cycles} cycles for one request`);
    }
    const html = cell.verify(output);
    const [ms] = sample.times;
    if (!Number.isFinite(ms) || ms <= 0) {
      throw new BenchmarkFailure({ reason: "environment-unavailable", detail: "The clock did not produce a positive finite duration", retryable: true });
    }
    return { html, ms };
  } finally {
    await request.close?.();
  }
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

// One session per side of a contrast, with uniform warmup and serial requests.
async function collectSeries({ cells, Benchmark, events }) {
  const sessions = [];
  const samples = cells.map(() => []);
  let failure = null;
  let side = 0;
  try {
    for (side = 0; side < cells.length; side++) {
      sessions.push(await cells[side].open());
    }
    if (cells[0].row.phase === "warm") {
      for (let cycle = 0; cycle < warmupRequests; cycle++) {
        for (side = 0; side < cells.length; side++) {
          await takeSample({ cell: cells[side], session: sessions[side] });
        }
      }
    }
    for (let cycle = 0; cycle < samplesPerSeries; cycle++) {
      const order = cells.length === 1 ? [0] : cycle % 2 === 0 ? [0, 1] : [1, 0];
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const pair = [];
        try {
          for (side of order) {
            pair[side] = await takeSample({ cell: cells[side], session: sessions[side], Benchmark });
          }
          for (side of order) {
            samples[side].push(pair[side]);
          }
          break;
        } catch (error) {
          if (!error.retryable) {
            throw error;
          }
          const { library, scenario, phase } = cells[side].row;
          events.push({ library, scenario, phase, against: cells[1 - side]?.row.library ?? null, cycle: cycle + 1, attempt, reason: error.message });
          if (attempt === maxAttempts) {
            throw error;
          }
        }
      }
    }
  } catch (error) {
    failure = { cell: cells[side], error };
  } finally {
    for (let i = sessions.length - 1; i >= 0; i--) {
      try {
        await sessions[i].close?.();
      } catch (error) {
        if (failure) {
          events.push({ ...cells[i].row, reason: "cleanup-error", detail: error.message });
        } else {
          failure = { cell: cells[i], error };
        }
      }
    }
  }
  return { samples, failure };
}

export async function measureGroup({ group, Benchmark, comparisons, events }) {
  const baseline = group.find(({ row }) => row.library === "noderuntime");
  const candidates = group.filter((cell) => cell !== baseline);
  const failures = new Map();
  const recordFailure = ({ cell, error }) => {
    const { library, scenario, phase } = cell.row;
    const result = failureResult(error);
    failures.set(cell, result);
    events.push({ library, scenario, phase, ...result });
  };
  const publish = ({ cell, samples, against }) => {
    const { row } = cell;
    const samplesMs = samples.map(({ ms }) => ms);
    row.status = "ok";
    row.route = libraries[row.library].route;
    row.html = samples.at(-1).html;
    (row.timings ??= []).push({ against, samplesMs, medianMs: median(samplesMs) });
  };

  if (baseline) {
    const completedContrasts = [];
    for (const candidate of candidates) {
      if (failures.has(baseline)) {
        break;
      }
      const { samples, failure } = await collectSeries({ cells: [baseline, candidate], Benchmark, events });
      if (failure) {
        recordFailure(failure);
        continue;
      }
      completedContrasts.push({ candidate, samples });
    }

    // A later failure invalidates the reference for the entire cell, not the candidate's own durations.
    const referenceIsValid = !failures.has(baseline);
    for (const { candidate, samples: [a, b] } of completedContrasts) {
      const { library, scenario, phase } = candidate.row;
      publish({ cell: candidate, samples: b, against: referenceIsValid ? baseline.row.library : null });
      if (!referenceIsValid) {
        continue;
      }
      publish({ cell: baseline, samples: a, against: library });
      const pairs = a.map(({ ms }, i) => ({ cycle: i + 1, order: i % 2 === 0 ? "AB" : "BA", aMs: ms, bMs: b[i].ms }));
      const ratios = pairs.map(({ aMs, bMs }) => aMs / bMs);
      const sorted = ratios.toSorted((x, y) => x - y);
      comparisons.push({
        scenario, phase, a: baseline.row.library, b: library, pairs,
        wgm: Math.exp(ratios.reduce((sum, ratio) => sum + Math.log(ratio), 0) / pairs.length),
        medianRatio: median(ratios),
        ratioIqr: [median(sorted.slice(0, 10)), median(sorted.slice(10))],
        medianRatioByOrder: { AB: median(ratios.filter((_, i) => i % 2 === 0)), BA: median(ratios.filter((_, i) => i % 2 === 1)) }
      });
    }
  }
  for (const cell of group) {
    if (cell.row.status === "ok") {
      continue;
    }
    if (!failures.has(cell)) {
      const { samples, failure } = await collectSeries({ cells: [cell], Benchmark, events });
      if (!failure) {
        publish({ cell, samples: samples[0], against: null });
        continue;
      }
      recordFailure(failure);
    }
    Object.assign(cell.row, failures.get(cell));
  }
}
