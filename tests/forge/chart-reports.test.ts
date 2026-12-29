import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir } from "../harness.ts";
import { plain, put, SALES } from "./charts.ts";
import { type Block, named, rewrite } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");
const said = (dir: string, ...args: string[]) => {
  const done = spawn([process.execPath, CLI, ...args, dir], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out.split("\n").filter(line => /画不全|画不了/.test(line));
};
const demo = (chart: Block, langs: readonly string[] = ["zh"]): string => {
  const dir = tempDir("forge-charts-");
  copyDemo(dir);
  put(dir, chart, langs);
  return dir;
};
const fixed = (y: Block, more: Block = {}) => plain({ axes: { y }, ...more });
const line = (lang: string, why: string) => `注意，${SALES} 的 ${lang} 里的块 chart：${why}`;
const OVER =
    "刻度只到 33，画不全：「二季度」是 34，「三季度」是 36。填大一点，或者清空，让它按数自己定",
  UNDER = "刻度从 22 开始，画不全：「一季度」是 21。填小一点，或者清空，让它按数自己定";
const PIE = {
    type: "pie",
    data: {
      table: [
        ["季度", "直营"],
        ["一季度", 21],
        ["二季度", -3],
      ],
    },
  },
  NEGATIVE = "饼图画不了负数，「二季度」是 -3。改成 0 或正数，或者用别的图";

describe("手写在文件里、画不全的图：拼的时候说出来，和图表面板里说的一样", () => {
  test.each(["line", "area", "bar"])("%s 的数超出写死的刻度：两头各说一行，图照样拼", type => {
    expect(said(demo(fixed({ min: 22, max: 33 }, { type })), "build")).toEqual([
      line("zh", OVER),
      line("zh", UNDER),
    ]);
  });

  test("饼图里有负数：每种语言说一行；发出去的那一份也说", () => {
    const dir = demo(PIE, ["zh", "en"]);
    expect(said(dir, "build")).toEqual([line("zh", NEGATIVE), line("en", NEGATIVE)]);
    expect(said(dir, "build", "--final")).toEqual([line("zh", NEGATIVE), line("en", NEGATIVE)]);
  });

  test("组里的图也说；装得下的、没写死刻度的、折线里有负数的都不说", () => {
    const dir = demo(PIE);
    rewrite(
      dir,
      SALES,
      raw =>
        void (raw.zh.blocks = [
          { id: "box", bbox: [40, 40, 500, 300], group: [named(raw.zh.blocks, "chart")] },
        ]),
    );
    expect(said(dir, "build")).toEqual([line("zh", NEGATIVE)]);
    for (const chart of [
      fixed({ min: 21, max: 36 }),
      plain(),
      { ...PIE, type: "line" },
      fixed({ max: 68 }, { stacked: true }),
    ])
      expect(said(demo(chart), "build")).toEqual([]);
  });
});

test.skipIf(!hasChrome())("查稿也说这几句，只查一种语言时只说那一种", () => {
  const dir = demo(fixed({ max: 33 }, { type: "line" }), ["zh", "en"]);
  expect(said(dir, "check")).toEqual([line("zh", OVER), line("en", OVER)]);
  expect(said(dir, "check", "--lang", "en")).toEqual([line("en", OVER)]);
});
