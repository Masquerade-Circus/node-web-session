import { constants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderCounter } from "./counter.mjs";

export const libraries = {
  noderuntime: { modules: ["node-web-session"], route: "NodeRuntime Window / outerHTML" },
  "happy-dom": { modules: ["happy-dom"], route: "Happy DOM Window / outerHTML" },
  jsdom: { modules: ["jsdom"], route: "jsdom JSDOM / outerHTML" },
  linkedom: { modules: ["linkedom"], route: "LinkeDOM parseHTML / outerHTML" },
  playwright: { modules: ["playwright-core"], route: "Playwright / headless Chromium / page.evaluate", browser: true },
  puppeteer: { modules: ["puppeteer-core"], route: "Puppeteer / headless Chromium / page.evaluate", browser: true },
  "react-dom-server": { modules: ["react", "react-dom/server"], route: "React renderToString", initialOnly: true },
  "vue-ssr": { modules: ["vue", "vue/server-renderer"], route: "Vue createSSRApp / renderToString", initialOnly: true }
};

export class BenchmarkFailure extends Error {
  constructor({ reason, detail, retryable = false }) {
    super(detail);
    this.reason = reason;
    this.retryable = retryable;
  }
}

export function failureResult(error) {
  const missingModule = ["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND", "ERR_DLOPEN_FAILED"].includes(error?.code);
  const reason = error instanceof BenchmarkFailure ? error.reason : missingModule ? "environment-unavailable" : "render-error";
  return { status: reason === "environment-unavailable" ? "blocked" : "failed", reason, detail: error?.message ?? String(error) };
}

const blankPage = "<!doctype html><html><head></head><body></body></html>";
const requestTimeoutMs = 30_000;
export const browserOptions = {
  headless: true,
  sandbox: true,
  transport: "pipe",
  viewport: { width: 800, height: 600 },
  args: ["--disable-background-networking"],
  clientDefaultArgs: true
};

export async function withDeadline({ run, milliseconds, detail }) {
  let timer;
  try {
    return await Promise.race([
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new BenchmarkFailure({ reason: "timeout", detail })), milliseconds);
      }),
      run()
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function configuredChromium() {
  const executablePath = process.env.BENCH_BROWSER_EXECUTABLE;
  if (typeof executablePath !== "string" || !isAbsolute(executablePath)) {
    throw new BenchmarkFailure({
      reason: "environment-unavailable",
      detail: "Set BENCH_BROWSER_EXECUTABLE to the absolute path of an installed Chromium executable"
    });
  }
  try {
    await access(executablePath, constants.X_OK);
    if (!(await stat(executablePath)).isFile()) {
      throw new Error("Not a file");
    }
  } catch {
    throw new BenchmarkFailure({
      reason: "environment-unavailable",
      detail: "BENCH_BROWSER_EXECUTABLE must be an executable file"
    });
  }
  return executablePath;
}

export async function installedVersions(modules) {
  const versions = {};
  for (const specifier of modules) {
    const parts = specifier.split("/");
    const name = parts[0].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
    try {
      const entry = fileURLToPath(import.meta.resolve(specifier));
      await access(entry, constants.R_OK);
      for (let dir = dirname(entry); ; dir = dirname(dir)) {
        const manifest = await readFile(join(dir, "package.json"), "utf8").catch((error) => {
          if (error.code !== "ENOENT") {
            throw error;
          }
          return null;
        });
        if (manifest !== null) {
          const pkg = JSON.parse(manifest);
          if (pkg.name === name && typeof pkg.version === "string") {
            versions[name] = pkg.version;
            break;
          }
        }
        if (dir === dirname(dir)) {
          throw new Error("Missing package metadata");
        }
      }
    } catch (error) {
      throw new BenchmarkFailure({ reason: "environment-unavailable", detail: `Cannot resolve ${specifier}: ${error.message}` });
    }
  }
  return versions;
}

async function openBrowser({ library, executablePath }) {
  const { headless, viewport, args, sandbox } = browserOptions;
  let browser;
  let page;
  try {
    if (library === "playwright") {
      const { chromium } = await import("playwright-core");
      browser = await chromium.launch({ executablePath, headless, args, chromiumSandbox: sandbox, timeout: requestTimeoutMs });
      page = await withDeadline({
        run: () => browser.newPage({ viewport }),
        milliseconds: requestTimeoutMs,
        detail: "Playwright did not create a page"
      });
    } else {
      const { launch } = await import("puppeteer-core");
      browser = await launch({
        executablePath, headless, args, pipe: true, timeout: requestTimeoutMs,
        protocolTimeout: requestTimeoutMs, defaultViewport: viewport
      });
      const context = await browser.createBrowserContext();
      page = await context.newPage();
    }
    const content = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'"><script>globalThis.renderCounter = ${renderCounter.toString()}</script></head><body></body></html>`;
    await page.setContent(content, { waitUntil: "domcontentloaded", timeout: requestTimeoutMs });
  } catch (error) {
    try {
      await browser?.close();
    } catch (cleanupError) {
      throw new BenchmarkFailure({
        reason: "environment-unavailable",
        detail: `${error.message}; browser cleanup: ${cleanupError.message}`
      });
    }
    throw new BenchmarkFailure({ reason: "environment-unavailable", detail: `Cannot prepare Chromium: ${error.message}` });
  }
  return {
    browserVersion: () => withDeadline({
      run: () => browser.version(), milliseconds: 5_000, detail: "Could not read Chromium version"
    }),
    render: (scenario) => withDeadline({
      run: () => page.evaluate((scenario) => globalThis.renderCounter({ surface: document.body, scenario }), scenario),
      milliseconds: requestTimeoutMs,
      detail: "Chromium did not return the counter HTML"
    }),
    reset: () => withDeadline({
      run: () => page.evaluate(() => { document.body.textContent = ""; }),
      milliseconds: requestTimeoutMs,
      detail: "Chromium did not reset the mount surface"
    }),
    close: () => browser.close()
  };
}

export async function openHost({ library, executablePath }) {
  if (libraries[library].browser) {
    return openBrowser({ library, executablePath });
  }
  if (library === "react-dom-server") {
    const { createElement: h } = await import("react");
    const { renderToString } = await import("react-dom/server");
    function Counter({ count }) {
      return h("div", { id: "app" }, h("button", { type: "button" }, "Increment count"), h("output", { "aria-label": "Count" }, count));
    }
    return { render: () => ({ html: renderToString(h(Counter, { count: 0 })) }) };
  }
  if (library === "vue-ssr") {
    const { createSSRApp, h } = await import("vue");
    const { renderToString } = await import("vue/server-renderer");
    const Counter = {
      props: ["count"],
      render() {
        return h("div", { id: "app" }, [h("button", { type: "button" }, "Increment count"), h("output", { "aria-label": "Count" }, this.count)]);
      }
    };
    return { render: async () => ({ html: await renderToString(createSSRApp(Counter, { count: 0 })) }) };
  }

  let document;
  let close;
  if (library === "noderuntime") {
    const { Window } = await import("node-web-session");
    document = new Window(new URL("https://runtime.invalid/")).document;
  } else if (library === "happy-dom") {
    const { Window } = await import("happy-dom");
    const window = new Window();
    document = window.document;
    close = () => window.happyDOM.close();
  } else if (library === "jsdom") {
    const { JSDOM } = await import("jsdom");
    const { window } = new JSDOM(blankPage);
    document = window.document;
    close = () => window.close();
  } else {
    const { parseHTML } = await import("linkedom");
    ({ document } = parseHTML(blankPage));
  }
  const surface = document.body;
  return {
    render: (scenario) => renderCounter({ surface, scenario }),
    reset: () => { surface.textContent = ""; },
    close
  };
}
