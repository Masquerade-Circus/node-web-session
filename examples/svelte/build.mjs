import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { compile } from "svelte/compiler";

await build({
  entryPoints: ["svelte.js"],
  bundle: true,
  platform: "browser",
  format: "esm",
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "dist/svelte.mjs",
  plugins: [
    {
      name: "svelte-client",
      setup({ onLoad }) {
        onLoad({ filter: /\.svelte$/ }, async ({ path }) => {
          const source = await readFile(path, "utf8");
          const { js, warnings } = compile(source, { filename: path, generate: "client" });
          return { contents: js.code, warnings: warnings.map(({ message }) => ({ text: message })) };
        });
      },
    },
  ],
});
