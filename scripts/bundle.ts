import { join } from "node:path";

const root = join(import.meta.dir, "..");
const outdir = process.argv[2] ?? join(root, "dist");
const WASM_LOOKUP = "require.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm')";
const WASM_BESIDE_CLI = "require('node:path').join(import.meta.dir, require('harfbuzzjs/dist/harfbuzz-subset.wasm'))";

const result = await Bun.build({
  entrypoints: [join(root, "src", "cli.ts")],
  target: "bun",
  outdir,
  naming: { entry: "cli.js", asset: "[name].[ext]" },
  plugins: [{
    name: "wasm-beside-cli",
    setup(build) {
      build.onLoad({ filter: /[\\/]subset-font[\\/]index\.js$/ }, async ({ path }) => {
        const source = await Bun.file(path).text();
        if (!source.includes(WASM_LOOKUP)) throw new Error(`subset-font 找 wasm 的写法变了，打包出的程序会去本机的 node_modules 里找：${path}`);
        return { contents: source.replace(WASM_LOOKUP, WASM_BESIDE_CLI), loader: "js" };
      });
    },
  }],
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
