import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copyDemo } from "../harness.ts";

export type Shape = Readonly<{ pages: number; blocks: number; words?: number }>;

const LANGS = ["zh", "en"] as const,
  COLUMNS = 20,
  MARGIN = 40;
const SAID = {
  zh: "华东新开八家店，单店投入控制在四百二十万元以内（含装修、设备和前三个月租金），十八个月回本。Store plan 2027 按现有门店的平均坪效估算；",
  en: "Eight new stores in East China, each under 4.2 million including fit-out, equipment and three months of rent, paid back in 18 months. ",
};

export const longText = (lang: "zh" | "en", length: number): string =>
  SAID[lang].repeat(Math.ceil(length / SAID[lang].length)).slice(0, length);

function block(lang: "zh" | "en", k: number, count: number): object {
  const columns = count > 60 ? COLUMNS : 8,
    rows = Math.ceil(count / columns),
    w = (960 - 2 * MARGIN) / columns,
    h = 440 / rows;
  const bbox = [MARGIN + (k % columns) * w, 50 + Math.floor(k / columns) * h, w - 4, h - 4].map(
      v => Math.round(v * 100) / 100,
    ),
    id = `k${k}`;
  const text = longText(lang, 12 + ((k * 7) % 30));
  if (k % 4 === 1) return { id, rect: text.slice(0, 12), bbox, fill: "#bg2", st: "9pt, #tx1" };
  if (k % 4 === 2)
    return {
      id,
      tbox: { runs: [{ text: text.slice(0, 8), st: "bold" }, { text: text.slice(8) }] },
      bbox,
      st: "9pt, #tx1",
      alignment: "center",
    };
  if (k % 4 === 3) return { id, rect: "", bbox, fill: "#accent1" };
  return { id, tbox: text, bbox, st: "9pt, #tx1" };
}

export function largeDeck(dir: string, { pages, blocks, words }: Shape): void {
  copyDemo(dir);
  for (const file of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", file));
  for (let page = 1; page <= pages; page++) {
    const sides = LANGS.map(lang => {
      const list = Array.from({ length: blocks }, (_, k) => block(lang, k, blocks));
      if (words && page === 1)
        list.push({
          id: "long",
          tbox: longText(lang, words),
          bbox: [40, 60, 880, 440],
          st: "6pt, #tx1",
        });
      return [lang, { blocks: list, notes: [{ text: `第 ${page} 页的讲稿` }] }];
    });
    writeFileSync(
      join(dir, "pages", `${String(page).padStart(3, "0")}-p${page}.forge`),
      JSON.stringify(Object.fromEntries(sides), null, 2) + "\n",
    );
  }
}
