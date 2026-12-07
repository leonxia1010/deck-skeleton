import { join } from "node:path";

const root = join(import.meta.dir, "..");
const outdir = process.argv[2] ?? join(root, "dist");
const result = await Bun.build({
  entrypoints: [join(root, "src", "cli.ts")],
  target: "bun",
  outdir,
  naming: { entry: "cli.js", asset: "[name].[ext]" },
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
