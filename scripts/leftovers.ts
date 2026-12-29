import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

export const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter(f => statSync(join(dir, f)).isFile())
    .sort();

export function leftovers(files: string[], fresh: string, src: string): string[] {
  const made = new Set(filesIn(fresh));
  const code = filesIn(src)
    .filter(f => f.endsWith(".ts"))
    .map(f => readFileSync(join(src, f), "utf8"))
    .join("\n");
  return files.filter(f => !made.has(f) && !code.includes(`"${basename(f)}"`));
}

if (import.meta.main) {
  const [skeleton, fresh, src] = process.argv.slice(2);
  const found = leftovers(filesIn(skeleton!), fresh!, src!);
  for (const f of found) console.log(f);
  process.exit(found.length ? 1 : 0);
}
