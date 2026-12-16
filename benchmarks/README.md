# Node Web Session render and interaction benchmark

The `benchmarks/render.mjs` runner uses the options listed in the [SSR comparison](../README.md#ssr-comparison) and measures the time to produce HTML with `buffalo-bench@3.0.0`.

## Workload and expected output

The test app is a counter with no network requests, timers, or external resources. All interactive DOMs use the same client entry, including browsers controlled from Node.js. The counter starts at `0`, has a `type="button"` button that increments its state, and shows the result in an `<output>` element. Server renderers receive the same initial state and produce the same semantic structure through their native entry points.

| Scenario | Request workload | Required output |
| --- | --- | --- |
| `first-render` | Mount the app or invoke the server renderer and obtain the initial HTML. | Counter fragment with one button and an `<output>` at `0`. No click. |
| `interactivity` | Mount the app, observe the counter at `0` and the button ready, call `button.click()` once in the app's DOM, wait for the update, and obtain the HTML. | Fragment from the same mounted app, with the counter at `1`. |

Each sample returns serialized HTML for the same fragment to the Node.js runner: the `#app` root with one button and one `<output>`. Whitespace, attribute order, and renderer annotations may differ. The runner checks the structure and value of the returned HTML without reconstructing it. The click must reach the app's real handler in the same mounted instance. Rendering again with injected state, modifying the DOM directly, or hydrating with another client does not count as an update by the tested option. The outcome is available HTML, not visual paint.

## Timing boundaries

Both phases use a monotonic clock and report milliseconds per request. The Node.js runner stops the clock when it receives the complete final HTML, including any round trip from the producing process or browser. Final HTML validation, reporting, and cleanup happen after that point. `interactivity` includes the wait for mounting and the observable update. Avoid fixed pauses that delay observation of the result.

| Phase | Starts | Includes |
| --- | --- | --- |
| `cold` | Before starting a fresh, isolated Node.js process for the sample. | Process startup, module loading, environment and app initialization, and startup and preparation of any required browser, page, or service. Ends after running the whole scenario and receiving its HTML. |
| `warm` | When mounting or rendering a request in a ready environment, before mounting or rendering any part of that request. | Mount or render, click and update if applicable, serialization, and return of HTML. The process, modules, APIs, and mounting surface are ready. The Node.js call to the browser is included when it initiates mounting. |

The main runner is already running when it takes samples. Dependency installation, binary preparation, and builds are outside both phases. `cold` uses fresh processes without flushing OS caches. In `warm`, setup resets mutable state and leaves a blank container or fresh data for the next request. A ready process or DOM may retain loaded code and environment resources, but every request mounts from scratch without reusing nodes, handlers, or counter state. A fresh window or page does not guarantee a reset of host module state. Keep options that modify globals isolated.

## Matrix and routes

The full matrix has **32 cells**: eight options, two scenarios, and two phases. The runner retains every selected cell, even if it cannot measure it. Tools grouped in the main README are listed here as separate executable options.

| `--library` ID | Node.js route | First render | Interactivity |
| --- | --- | --- | --- |
| `noderuntime` | `node-web-session` environment, client entry, and fragment serialization with `root.outerHTML`. The benchmark keeps `noderuntime` as its library ID. | Supported. | Supported. |
| `happy-dom` | Live DOM with `Window`, client entry, and fragment serialization. Uses the same DOM for the click. | Supported. | Supported. |
| `jsdom` | `JSDOM`, client entry in the DOM environment, and fragment serialization. | Supported. | Supported. |
| `linkedom` | `parseHTML()`, client entry, and fragment serialization. | Supported. | Supported. |
| `playwright` | Playwright client in Node.js, compatible headless Chromium, and the client entry in the page. | Supported. | Supported. |
| `puppeteer` | Puppeteer client in Node.js with the same Chromium and page workload. | Supported. | Supported. |
| `react-dom-server` | `react-dom/server`, `renderToString()` for the initial React tree. | Supported. | `failed / unsupported-scenario` in both phases: the server returns HTML without a mounted app to receive the click. |
| `vue-ssr` | Vue server entry with `createSSRApp()` and `renderToString()`. | Supported. | `failed / unsupported-scenario` in both phases: the server returns HTML without a mounted app to receive the click. |

"Supported" describes the intended route, not a verified outcome. Happy DOM uses a live DOM in both scenarios so the same client route runs in both phases. Playwright and Puppeteer control the browser from Node.js and dispatch a synthetic `button.click()` in the page, just as the other DOM routes do. The benchmark excludes standalone browser workflows, pointer input, layout, and paint. If an adapter needs a page or server for the same workload, startup counts in `cold` and per-request use counts in `warm`. The report names each route because latency can include process, browser, server, or transport costs as well as library work.

## Run the benchmark

Run the commands from `repos-modulos/node-web-session/` with Node.js. For the full matrix, use an LTS version compatible with the pinned dependencies: Node.js 22.13 or later in the 22 line, or Node.js 24 LTS or later. Install dependencies with `npm ci --ignore-scripts` and build the ESM entry as described in [Develop](../README.md#develop). `--library`, `--scenario`, and `--phase` each select one value and default to all values when omitted. The runner intersects the filters. The default mode is `measure`. `--list` and `--check` are mutually exclusive.

```sh
node benchmarks/render.mjs --list
node benchmarks/render.mjs --check --library noderuntime --phase warm
node benchmarks/render.mjs --check --library react-dom-server --scenario interactivity
node benchmarks/render.mjs --library noderuntime --phase warm --scenario first-render
BENCH_BROWSER_EXECUTABLE=/absolute/path/to/chromium node benchmarks/render.mjs
```

- `--list` returns the filtered inventory without preparing hosts, loading adapters, or starting processes. Listed cells have no outcome yet.
- Use `--scenario interactivity` for the interaction workload. The old scenario identifier is no longer accepted by the CLI. The Markdown formatter can still read archived reports with the old label and displays it as `interactivity` without rewriting the archive.
- `--check` runs each selected route once and applies the same HTML and click checks without timing or publishing performance results. The `noderuntime` `warm` route runs in the runner process. Known unsupported cells are classified before the runner starts resources.
- `measure` uses `buffalo-bench` and follows the sampling protocol below. The `playwright-core` and `puppeteer-core` adapters require `BENCH_BROWSER_EXECUTABLE` to be the absolute path to a compatible Chromium executable. The pinned clients target Chromium `160.0.8195.19`. Both use the same binary with headless mode, sandbox enabled, pipe transport, and an 800 × 600 viewport. Each client retains its default launch arguments. The runner neither downloads nor replaces the binary. It prepares the page with local HTML and JavaScript in memory, without a server.

### Output and failures

The runner writes one JSON document to stdout with `mode` (`list`, `check`, or `measure`) and `rows`. Each row is identified by `library`, `scenario`, and `phase`. Diagnostics go to stderr rather than into the JSON. In `list`, rows only identify cells. In the other modes, the runner publishes these outcomes:

| `status` | Condition | Result fields |
| --- | --- | --- |
| `ok` | The route returned and passed validation of the scenario's HTML. | `html` holds validated output. Only `measure` includes `timings`. |
| `failed` | The option cannot complete the scenario, raises an execution error, times out, or returns invalid HTML. | `reason` (`unsupported-scenario`, `render-error`, `timeout`, or `invalid-output`) and `detail`. No successful `html`, `timings`, or substitute duration. |
| `blocked` | The environment prevents checking the route or collecting valid samples, for example because a binary is missing or host restrictions prevent startup. | `reason: "environment-unavailable"` and `detail` describing the blocker. No successful `html` or `timings`. |

A browser environment blocker does not hide known failures in other adapters. An outcome other than `ok` does not remove any other selected row. The process exits with `0` for a valid inventory or a run with all rows `ok`, `1` if any row is `failed` or `blocked`, and `2` for invalid arguments or a runner error that prevents writing the matrix or report. The full matrix may return `1` even if all supported routes work. Checking `react-dom-server` for `interactivity` returns both failed rows and exits with `1`, without starting resources.

### Automatic results report

At the end of `measure`, the runner writes [`benchmarks/RESULTS.md`](RESULTS.md) and prints its path to stderr. Each run replaces that file with the selected results, including any `failed` or `blocked` cells. The runner leaves the protocol intact. If it cannot write the report, it keeps the matrix JSON on stdout, prints the error to stderr, and exits with `2`. `--list` and `--check` do not write the report.

The report records the CPU model, operating system and release, architecture, system-reported total RAM, and GPUs visible to the Node.js host. It uses `lspci` on Linux, `system_profiler` on macOS, or PowerShell on Windows when available. If the probe finds no model, the report marks the GPU as undetected. A virtual machine may report a virtual adapter. Probing and writing the report take place outside the measured intervals.

- Each option, including NodeRuntime, has one row per scenario and phase. If an option has several series in a cell, its median pools their valid samples. Operations per second are `1000 / medianMs`. The JSON retains each series with `against`, `samplesMs`, `medianMs`, and `opsPerSecond`.
- Each B's score is its paired `wgm` from the JSON. A (NodeRuntime) has a score of `1`. The cell table divides its best score by each option's score and ranks from lowest to highest before rounding. The fastest option gets `1.000`, and higher values indicate more slowdown. WGM and median latency can give different rankings. Comparisons between alternatives through NodeRuntime are indirect: their samples were not paired with one another.
- If only one option was measured, it gets `1.000` in its cell by definition, without creating a contrast. Otherwise, options without valid contrasts retain their medians and rates without a rank. Failed and blocked rows keep their reasons and show no metrics. The stdout JSON retains the original `A/B` WGMs, pairs, dispersion, and events.
- The consolidated table shows separate average rates for first render and interactivity. For each scenario, calculate `1000 / medianMs` for each measured phase, then take the arithmetic mean of those rates with equal weight per phase. With one measured phase, the average equals that phase's rate. A dash marks a scenario with no measured rate.
- Coverage is complete when an option has measurements and valid paired evidence for every selected scenario and phase. Partial coverage lists the measurements available. An option needs a valid paired score in every selected scenario and phase to qualify for the global WGM, and at least two options must qualify for a ranking. The global calculation gives each selected scenario and phase equal weight. Divide the highest eligible geometric mean of the scores by each option's geometric mean. The fastest qualifying option is `1.000`. In a filtered report, coverage and WGM apply only to the selected scope. Missing and unpaired results receive no substitute score or penalty. The global WGM is a relative score, not pooled latency.

### Sampling and interpretation

The runner measures one request per sample and runs requests in sequence. The reported ops/s express median latency as a rate for comparing the measured scenarios.

- `buffalo-bench` measures the callback containing the entire phase. Each valid sample represents one complete request. The runner checks that the engine recorded one cycle and left no error in `Benchmark.error`. Hooks may prepare or clean up outside the timer when that work is outside the phase. In `cold`, starting the process, loading modules, and waiting for HTML are inside the callback. In `warm`, the callback starts mounting or rendering a request in a ready environment. Timeouts bound the wait for the result, not the tool's sampling budget.
- Warm up `warm` routes equally before saving samples. Start with fresh state for each `cold` sample. For each contrast within a scenario and phase, use NodeRuntime as A and the other route as B. Run **20 valid pairs in sequence** in `AB, BA, AB, BA, …` order, with 20 samples per variant. The runner controls the order outside `Suite.run()` and stores the pairs in capture order. `buffalo-bench` sorts `times` by duration, so that array does not record a suite's chronological order. If the selection has no usable contrast with A, take 20 samples per selected route without publishing a paired ratio.
- In `measure`, `timings` contains `samplesMs` and `medianMs` for each series. The runner keeps A's series separate for each contrast, identifies the other option with `against`, and uses `against: null` for an unpaired series. `comparisons` records the pairs, their order, both values, and the geometric mean of the `A/B` ratios (WGM, equal weight per pair). The runner computes that ratio only for positive finite durations of successful routes in the same scenario and phase. It retains valid slow samples, dispersion, and differences by run order. If the environment invalidates a pair, it records the cause and retries both sides in the same order within a bounded budget. If the environment prevents completion of a cell, it marks the cell `blocked`. Route failures remain visible and do not enter relative comparisons.
- The report records the Node.js version, platform, architecture, option versions, and browser version and configuration when applicable. Cell timings keep `cold` and `warm` separate. The consolidated ranking applies only to this workload and scope: semantically equivalent HTML can require different work. Observing startup, mounting, updates, and transmission separately can help locate costs, but those observations do not replace the full phase timings.

The runner makes three warmup requests per side in `warm`. For an invalid duration or transient lack of resources when creating a process, it records the incident in `events` and allows up to three attempts for the same pair. If a contrast cannot complete, the remaining route can still publish an unpaired series. If NodeRuntime fails or becomes blocked after completing a contrast for the same scenario and phase, that outcome takes precedence. The report omits the affected contrasts and retains the other routes' valid series with `against: null`. The JSON includes the interquartile range and the median ratios by order. Every measured row identifies its route in `route`.

Focused verification can inspect the matrix, output format, HTML checks, and expected failures without taking measurements. The runner manages only resources it starts. Verification of routes that require terminating processes needs specific authorization.

## Historical consolidated benchmark results

This table summarizes the December 16, 2026 benchmark run. The run used a fresh build of the final NodeRuntime checkout, with `root.outerHTML` for fragment serialization, and Chrome 157 with its sandbox enabled. The matrix contains 28 measured results, four unsupported interactivity results, and no blocked results.

**Average ops/s.** For each measured phase, the benchmark converts median latency to ops/s and averages the resulting rates across phases.

**Coverage.** The global WGM includes options with paired A/B results in all four cases: cold and warm first render, and cold and warm interactivity. Options with partial coverage still show results for the cases they completed.

See the included [benchmark report](RESULTS.md) for the environment and per-phase results. Future local runs replace that file without changing the snapshot below.

| Option | First render (avg ops/s) | Interactivity (avg ops/s) | Coverage | Global WGM |
| --- | ---: | ---: | --- | ---: |
| noderuntime | 22778.7 | 7404.28 | Complete | 1.000 |
| linkedom | 20731.1 | 4096.56 | Complete | 2.44407 |
| happy-dom | 8312.65 | 3152.41 | Complete | 4.54507 |
| jsdom | 1943.82 | 1072.90 | Complete | 11.6220 |
| puppeteer | 576.664 | 525.299 | Complete | 14.7829 |
| playwright | 375.305 | 338.761 | Complete | 21.4336 |
| react-dom-server | 3920.14 | — | Partial: first-render / cold, first-render / warm | — |
| vue-ssr | 4685.59 | — | Partial: first-render / cold, first-render / warm | — |

React DOM Server and Vue SSR measured first render only. Their server renderers returned HTML without a mounted app to receive the click, so neither option has a global WGM for the full scope.
