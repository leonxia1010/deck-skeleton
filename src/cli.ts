import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { main as forge } from "./pptx/cli.ts";

const MIN_BUN = "1.4.5";

function version(): string {
  for (const dir of [import.meta.dir, dirname(import.meta.dir)]) {
    const file = join(dir, "VERSION");
    if (existsSync(file)) return readFileSync(file, "utf8").trim();
  }
  return "dev";
}

if (!Bun.semver.satisfies(Bun.version, `>=${MIN_BUN}`)) {
  console.error(`Bun 版本太旧：现在是 ${Bun.version}，要 ${MIN_BUN} 或更新。升级：brew upgrade bun`);
  process.exit(1);
}

const [command, ...args] = process.argv.slice(2);
if (command === "--version") {
  console.log(version());
} else if (command === "forge") {
  process.exitCode = forge(args);
} else {
  console.error("用法：bun cli.js --version | forge <输入.forge>... -o <输出.pptx> [--asset-dir 目录]... [--json]");
  process.exit(2);
}
