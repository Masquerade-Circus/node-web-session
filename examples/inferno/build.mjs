import { build } from "esbuild";

await build({
  entryPoints: ["inferno.jsx"],
  bundle: true,
  platform: "browser",
  format: "esm",
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "dist/inferno.mjs",
});
