import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const STARTS: Record<number, string> = { 3: "市场", 11: "打法", 21: "预算" };
export const nameOf = (k: number) => `p${String(k + 1).padStart(2, "0")}`;
export const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
export const pages = (dir: string) =>
  readdirSync(join(dir, "pages"))
    .sort()
    .map(f => `pages/${f}`);

export function layDeck(
  dir: string,
  count: number,
  starts: Record<number, string>,
  titles: Record<number, string> = {},
): void {
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "分节", langs: ["zh"] }) + "\n");
  writeFileSync(
    join(dir, "deck.forge"),
    JSON.stringify(
      { schema: "deck.v1", width: 960, height: 540, langs: ["zh"], layouts: { 内页: { zh: [] } } },
      null,
      2,
    ) + "\n",
  );
  mkdirSync(join(dir, "pages"));
  for (let k = 0; k < count; k++) {
    const page = {
      ...(starts[k] === undefined ? {} : { section: starts[k] }),
      layout: "内页",
      zh: {
        blocks: [{ id: "title", tbox: titles[k] ?? `第 ${k + 1} 页`, bbox: [40, 40, 800, 60] }],
      },
    };
    writeFileSync(
      join(dir, `pages/${String(k + 1).padStart(2, "0")}-${nameOf(k)}.forge`),
      k % 2 ? JSON.stringify(page) + "\n" : JSON.stringify(page, null, 4),
    );
  }
}
