import { strFromU8, unzipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, spawn } from "../harness.ts";
import { type Block, LANGS, named, rewrite } from "./service.ts";

export const SALES = "pages/04-sales.forge";
export const KINDS = ["bar", "line", "area", "pie", "doughnut"] as const;
const TABLE = [
  ["季度", "直营", "加盟"],
  ["一季度", 21, 32],
  ["二季度", 23, 34],
  ["三季度", 25, 36],
];

export const chartOf = (dir: string, id = "chart", lang = "zh"): Block =>
  named(JSON.parse(readFileSync(join(dir, SALES), "utf8"))[lang].blocks, id).chart;

export function put(dir: string, chart: Block, langs: readonly string[] = LANGS): void {
  rewrite(dir, SALES, raw =>
    langs.forEach(lang => (named(raw[lang].blocks, "chart").chart = structuredClone(chart))),
  );
}
export const plain = (more: Block = {}): Block => ({
  type: "bar",
  data: { table: structuredClone(TABLE) },
  ...more,
});

export function everyKind(dir: string): void {
  rewrite(dir, SALES, raw =>
    LANGS.forEach(
      lang =>
        (raw[lang].blocks = KINDS.map((type, k) => ({
          id: type,
          chart: plain({ type, series: ["直营", "加盟"].map(value => ({ value, labels: true })) }),
          bbox: [40 + (k % 3) * 300, 40 + Math.floor(k / 3) * 240, 280, 220],
          st: "9pt",
        }))),
    ),
  );
}

export type Drawn = {
  names: string[];
  categories: string[];
  values: (number | null)[][];
  formats: string[];
  labelled: boolean[];
  axis: string | undefined;
  sheet: string;
};
const between = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<c:${tag}>([^]*?)</c:${tag}>`, "g"))].map(m => m[1]!);
const unescape = (text: string) =>
  text
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
function points(xml: string): (string | null)[] {
  const all: (string | null)[] = Array(Number(/<c:ptCount val="(\d+)"/.exec(xml)![1])).fill(null);
  for (const [, at, value] of xml.matchAll(/<c:pt idx="(\d+)">\s*<c:v>([^<]*)<\/c:v>/g))
    all[Number(at)] = unescape(value!);
  return all;
}

export function exported(dir: string, lang = "zh"): { charts: Drawn[]; said: string } {
  const out = join(dir, "out.pptx"),
    done = spawn(
      [
        process.execPath,
        join(REPO, "src", "forge", "cli.ts"),
        "pptx",
        dir,
        "--lang",
        lang,
        "-o",
        out,
      ],
      dir,
    );
  if (done.code) throw new Error(done.err || done.out);
  const files = unzipSync(readFileSync(out)),
    count = Object.keys(files).filter(name => /^ppt\/charts\/chart\d+\.xml$/.test(name)).length;
  const charts = Array.from({ length: count }, (_, k): Drawn => {
    const xml = strFromU8(files[`ppt/charts/chart${k + 1}.xml`]!),
      series = between(xml, "ser"),
      book = unzipSync(files[`ppt/embeddings/Microsoft_Excel_Sheet${k + 1}.xlsx`]!);
    return {
      names: series.map(one => points(between(one, "tx")[0]!)[0]!),
      categories: series.length ? points(between(series[0]!, "cat")[0]!).map(String) : [],
      values: series.map(one =>
        points(between(one, "val")[0]!).map(value => (value === null ? null : Number(value))),
      ),
      formats: series.map(one => unescape(between(one, "formatCode")[0]!)),
      labelled: series.map(one =>
        between(one, "dLbls").some(labels => /<c:showVal val="1"/.test(labels)),
      ),
      axis: between(xml, "valAx")[0],
      sheet: strFromU8(book["xl/worksheets/sheet1.xml"]!),
    };
  });
  return { charts, said: done.out };
}
