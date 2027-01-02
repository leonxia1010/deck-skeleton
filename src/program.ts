import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { textAt } from "./deck/read.ts";

const MIN_BUN = "1.4.5";

export function version(home: string): string {
  for (const dir of [home, dirname(home)]) {
    const file = join(dir, "VERSION");
    if (existsSync(file)) return textAt(file).trim();
  }
  return "dev";
}

export function requireBun(): void {
  if (!Bun.semver.satisfies(Bun.version, `>=${MIN_BUN}`)) {
    console.error(
      `Bun 版本太旧：现在是 ${Bun.version}，要 ${MIN_BUN} 或更新。升级：brew upgrade bun`,
    );
    process.exit(1);
  }
}
