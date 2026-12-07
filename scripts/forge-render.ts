import { parseArgs } from "node:util";
import { renderFiles } from "../src/pptx/renderer.ts";
import { ForgeError } from "../src/pptx/schema.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { output: { type: "string", short: "o" }, "asset-dir": { type: "string", multiple: true, default: [] } },
});

if (!values.output || !positionals.length) {
  console.error("用法：bun scripts/forge-render.ts <输入.forge...> -o <输出.pptx> [--asset-dir 目录]");
  process.exit(2);
}

try {
  const result = renderFiles(positionals, values.output, values["asset-dir"]);
  console.log(`wrote ${result.output} (${result.slideCount} slides)`);
  result.warnings.forEach(warning => console.error(`warning: ${warning}`));
} catch (error) {
  if (!(error instanceof ForgeError)) throw error;
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
}
