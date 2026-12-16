import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { build } from "esbuild";
import { compileScript, parse } from "vue/compiler-sfc";

await build({
  entryPoints: ["vue.js"],
  bundle: true,
  platform: "browser",
  format: "esm",
  define: {
    "process.env.NODE_ENV": '"production"',
    __VUE_OPTIONS_API__: "false",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
  },
  outfile: "dist/vue.mjs",
  plugins: [
    {
      name: "vue-sfc",
      setup({ onLoad }) {
        onLoad({ filter: /\.vue$/ }, async ({ path }) => {
          const source = await readFile(path, "utf8");
          const { descriptor, errors } = parse(source, { filename: path });
          if (errors.length > 0) {
            return { errors: errors.map((error) => ({ text: typeof error === "string" ? error : error.message })) };
          }

          const { content } = compileScript(descriptor, { id: path, inlineTemplate: true, isProd: true });
          return { contents: content, resolveDir: dirname(path) };
        });
      },
    },
  ],
});
