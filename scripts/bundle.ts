import { cpSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const forge = process.argv[2] === "--forge";
const outdir = process.argv[forge ? 3 : 2] ?? join(root, forge ? "dist-forge" : "dist");
const FORGE_FRONT = ["shell.html", "deck.js", "deck.css", "guides.js", "guides.css", "versions.js", "versions.css", "notes.js", "notes.css", "review.js", "review.css", "layout.js", "shell.css", "edit.css"];
const FORGE_OWN = ["forge-edit.js", "forge-edit.css"];
const WASM_LOOKUP = "require.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm')";
const WASM_BESIDE_CLI = "require('node:path').join(import.meta.dir, require('harfbuzzjs/dist/harfbuzz-subset.wasm'))";
const DIRNAME_IN_WAWOFF2 = 'scriptDirectory=__dirname+"/"';
const DIRNAME_BESIDE_CLI = 'scriptDirectory=import.meta.dir+"/"';

function swap(path: string, source: string, from: string, to: string, why: string) {
  if (!source.includes(from)) throw new Error(`${why}：${path}`);
  return { contents: source.replace(from, to), loader: "js" as const };
}

const result = await Bun.build({
  entrypoints: [join(root, "src", ...(forge ? ["forge", "cli.ts"] : ["cli.ts"]))],
  target: "bun",
  outdir,
  naming: { entry: "cli.js", asset: "[name].[ext]" },
  plugins: [{
    name: "no-paths-from-this-machine",
    setup(build) {
      build.onLoad({ filter: /[\\/]subset-font[\\/]index\.js$/ }, async ({ path }) =>
        swap(path, await Bun.file(path).text(), WASM_LOOKUP, WASM_BESIDE_CLI, "subset-font 找 wasm 的写法变了，打包出的程序会去本机的 node_modules 里找"));
      build.onLoad({ filter: /[\\/]wawoff2[\\/]build[\\/]\w+_binding\.js$/ }, async ({ path }) =>
        swap(path, await Bun.file(path).text(), DIRNAME_IN_WAWOFF2, DIRNAME_BESIDE_CLI, "wawoff2 用 __dirname 的写法变了，打包时会把本机路径写进程序"));
    },
  }],
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
for (const output of result.outputs) {
  const bytes = Buffer.from(await output.arrayBuffer());
  const leaked = [root, homedir()].find(path => bytes.includes(path));
  if (leaked) {
    console.error(`打包结果里有本机路径 ${leaked}：${output.path}`);
    process.exit(1);
  }
}
for (const name of ["pptx-defaults", "raster.wasm"]) cpSync(join(root, "src", "pptx", name), join(outdir, name), { recursive: true });
if (forge) for (const name of FORGE_FRONT) cpSync(join(root, "skill", "skeleton", name), join(outdir, name));
if (forge) for (const name of FORGE_OWN) cpSync(join(root, "src", "forge", "front", name), join(outdir, name));
if (forge) cpSync(join(root, "src", "forge", "web", "preset-geometry.LICENSE"), join(outdir, "preset-geometry.LICENSE"));
