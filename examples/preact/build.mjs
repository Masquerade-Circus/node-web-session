import { build } from "esbuild";

await build({
  entryPoints: ["preact.jsx"],
  bundle: true,
  platform: "browser",
  format: "esm",
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "dist/preact.mjs",
});
