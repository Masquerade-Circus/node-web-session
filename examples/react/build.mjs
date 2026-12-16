import { build } from "esbuild";

await build({
  entryPoints: ["react.jsx"],
  bundle: true,
  platform: "browser",
  format: "esm",
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "dist/react.mjs",
});
