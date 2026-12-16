# NodeRuntime render and interaction benchmark results

- Report date (UTC): 2026-12-16T16:03:42.579Z
- CPU: AMD Ryzen 7 7840HS w/ Radeon 780M Graphics
- Operating system: Linux 7.0.0-48-generic (linux, x64)
- System-reported total RAM: 15.07 GiB (16178003968 bytes)
- GPU: VMware SVGA II Adapter
- Node.js: v24.18.0
- NODE_ENV: Unset
- Versions: noderuntime 1.0.0, happy-dom 20.14.6, jsdom 29.1.1, linkedom 0.18.15, playwright-core 1.66.0, puppeteer-core 26.2.0, react 19.3.1, react-dom 19.3.1, vue 3.5.47, buffalo-bench 3.0.0
- Chromium: {"playwright":"157.0.8103.50","puppeteer":"Chrome/157.0.8103.50"}
- Chromium configuration: {"headless":true,"sandbox":true,"transport":"pipe","viewport":{"width":800,"height":600},"args":\["--disable-background-networking"\],"clientDefaultArgs":true}

Each option has one row per cell. If it has several series in that cell, the median pools their samples. Operations per second (ops/s) are `1000 / medianMs`.

A cell's normalized weighted geometric mean (WGM) divides its best score by the option's score. A candidate's score is the geometric mean of its paired `A/B` latency ratios, with equal weights per pair. NodeRuntime is A and has a score of `1`. The fastest option shows `1.000`, and higher values indicate more slowdown. A sole measured option gets `1.000` in its cell by definition. With several measured options, an option without a valid contrast has no WGM.

If an alternative is fastest, comparisons between alternatives use the shared NodeRuntime reference indirectly. The runner did not sample those alternatives as pairs. The JSON retains the original A/B contrasts, and ranking by WGM may differ from ranking by median.

## Consolidated benchmark results

Selected scope: `first-render / cold`, `first-render / warm`, `interactivity / cold`, `interactivity / warm`.

**Average ops/s.** For each measured phase, the benchmark converts median latency to ops/s and averages the resulting rates across phases for each scenario. A dash means there is no measured rate for that scenario.

**Coverage.** The global WGM includes options with paired A/B results in every selected scenario and phase. Options with partial coverage still show results for the cases they completed.

The global WGM gives equal weight to each selected scenario and phase. It divides the highest eligible geometric mean of the paired scores by the option's geometric mean. Lower is faster, with `1.000` as the base. A ranking requires at least two options with complete coverage. Partial and unpaired results remain in the detailed tables.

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

## first-render / cold

| Option | Route | Median (ms) | ops/s | Normalized WGM | Status |
| --- | --- | ---: | ---: | ---: | --- |
| noderuntime | NodeRuntime Window / outerHTML | 41.2423 | 24.2469 | 1.000 | ok |
| react-dom-server | React renderToString | 62.5654 | 15.9833 | 1.50969 | ok |
| vue-ssr | Vue createSSRApp / renderToString | 87.0864 | 11.4829 | 2.12757 | ok |
| linkedom | LinkeDOM parseHTML / outerHTML | 157.709 | 6.34080 | 3.76952 | ok |
| happy-dom | Happy DOM Window / outerHTML | 308.967 | 3.23660 | 7.42658 | ok |
| puppeteer | Puppeteer / headless Chromium / page.evaluate | 486.456 | 2.05568 | 11.8825 | ok |
| playwright | Playwright / headless Chromium / page.evaluate | 641.648 | 1.55849 | 15.2840 | ok |
| jsdom | jsdom JSDOM / outerHTML | 682.387 | 1.46544 | 16.5168 | ok |

## first-render / warm

| Option | Route | Median (ms) | ops/s | Normalized WGM | Status |
| --- | --- | ---: | ---: | ---: | --- |
| noderuntime | NodeRuntime Window / outerHTML | 0.0219620 | 45533.2 | 1.000 | ok |
| linkedom | LinkeDOM parseHTML / outerHTML | 0.0241220 | 41455.9 | 1.84502 | ok |
| happy-dom | Happy DOM Window / outerHTML | 0.0601610 | 16622.1 | 3.48509 | ok |
| vue-ssr | Vue createSSRApp / renderToString | 0.106841 | 9359.70 | 4.30017 | ok |
| react-dom-server | React renderToString | 0.127807 | 7824.30 | 6.24243 | ok |
| jsdom | jsdom JSDOM / outerHTML | 0.257322 | 3886.18 | 9.20159 | ok |
| puppeteer | Puppeteer / headless Chromium / page.evaluate | 0.868603 | 1151.27 | 25.6223 | ok |
| playwright | Playwright / headless Chromium / page.evaluate | 1.33502 | 749.052 | 46.3639 | ok |

## interactivity / cold

| Option | Route | Median (ms) | ops/s | Normalized WGM | Status |
| --- | --- | ---: | ---: | ---: | --- |
| noderuntime | NodeRuntime Window / outerHTML | 44.5761 | 22.4336 | 1.000 | ok |
| linkedom | LinkeDOM parseHTML / outerHTML | 161.183 | 6.20412 | 3.52199 | ok |
| happy-dom | Happy DOM Window / outerHTML | 304.554 | 3.28350 | 6.74760 | ok |
| puppeteer | Puppeteer / headless Chromium / page.evaluate | 491.902 | 2.03292 | 10.9803 | ok |
| playwright | Playwright / headless Chromium / page.evaluate | 646.405 | 1.54702 | 14.3479 | ok |
| jsdom | jsdom JSDOM / outerHTML | 670.463 | 1.49151 | 15.1973 | ok |
| react-dom-server | — | — | — | — | failed / unsupported-scenario |
| vue-ssr | — | — | — | — | failed / unsupported-scenario |

## interactivity / warm

| Option | Route | Median (ms) | ops/s | Normalized WGM | Status |
| --- | --- | ---: | ---: | ---: | --- |
| noderuntime | NodeRuntime Window / outerHTML | 0.0676310 | 14786.1 | 1.000 | ok |
| linkedom | LinkeDOM parseHTML / outerHTML | 0.122146 | 8186.92 | 1.45675 | ok |
| happy-dom | Happy DOM Window / outerHTML | 0.158691 | 6301.53 | 2.44349 | ok |
| jsdom | jsdom JSDOM / outerHTML | 0.466351 | 2144.31 | 7.89905 | ok |
| puppeteer | Puppeteer / headless Chromium / page.evaluate | 0.953683 | 1048.57 | 14.2856 | ok |
| playwright | Playwright / headless Chromium / page.evaluate | 1.47934 | 675.975 | 20.7577 | ok |
| react-dom-server | — | — | — | — | failed / unsupported-scenario |
| vue-ssr | — | — | — | — | failed / unsupported-scenario |
