import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { type Block, LANGS } from "./service.ts";

afterAll(cleanUp);

const RADIAL = "#FF0000,#0000FF@c50,50",
  STRAIGHT = "#FF0000,#0000FF",
  TABLE = [
    ["城市", "直营"],
    ["上海", 3],
    ["杭州", 2],
    ["苏州", 4],
  ];

const chart = (id: string, type: string, series: Block, more: Block = {}): Block => ({
  id,
  chart: {
    type,
    series: [{ value: "直营", ...series }],
    legend: { show: false },
    data: { table: TABLE },
    ...more,
  },
  bbox: [40, 40, 300, 200],
  st: "9pt",
});

function deckOf(blocks: readonly Block[]): string {
  const dir = tempDir("forge-chart-colours-");
  copyDemo(dir);
  for (const file of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", file));
  writeFileSync(
    join(dir, "pages", "01-only.forge"),
    JSON.stringify({ master: false, zh: { title: "页", blocks }, en: { title: "页", blocks } }),
  );
  return dir;
}

const ask = (dir: string, ...args: string[]) => {
  const done = spawn(
    [process.execPath, join(REPO, "src", "forge", "cli.ts"), args[0]!, dir, ...args.slice(1)],
    dir,
  );
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out.split("\n");
};

const PAINTED = `async (id, lang, spots) => {
  const svg = document.querySelector('.slide[lang="' + lang + '"] .b[data-id="' + id + '"] svg'),
    { width, height } = svg.viewBox.baseVal,
    scale = 4,
    copy = svg.cloneNode(true);
  const lost = [...svg.querySelectorAll('[fill^="url("], [stroke^="url("]')].filter(node =>
    ['fill', 'stroke'].some(key => {
      const at = /^url\\(#(.+)\\)$/.exec(node.getAttribute(key) ?? '');
      return at && (document.querySelectorAll('[id="' + at[1] + '"]').length !== 1 || !svg.contains(document.getElementById(at[1])));
    }),
  ).length;
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', width * scale);
  copy.setAttribute('height', height * scale);
  copy.removeAttribute('style');
  const text = copy.outerHTML.replace(/var\\((--[a-z0-9]+)\\)/g, (_, name) => getComputedStyle(svg).getPropertyValue(name).trim()),
    image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: width * scale, height: height * scale }),
    ink = canvas.getContext('2d');
  ink.drawImage(image, 0, 0);
  const at = (x, y) => [...ink.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data];
  return { lost, colours: spots(svg).map(([x, y]) => at(x, y)) };
}`;

type Painted = { lost: number; colours: number[][] };
const named = ([r, g, b, a]: readonly number[]): string =>
  a! < 128
    ? "空"
    : r! > 215 && g! < 60 && b! < 60
      ? "红"
      : b! > 215 && r! < 60 && g! < 60
        ? "蓝"
        : g! > 215 && r! < 60 && b! < 60
          ? "绿"
          : "别的";

const inFigures = (tag: string, spots: string) =>
  `svg => [...svg.querySelectorAll(':scope > ${tag}')].filter(node => node.getBBox().width > 12).flatMap(node => { const { x, y, width, height } = node.getBBox(); return ${spots}; })`;
const MIDDLE = "[x + width / 2, y + height / 2]",
  TOP_LEFT = "[x + 0.4, y + 0.4]",
  LEFT = "[x + 1, y + height - 1]",
  RIGHT = "[x + width - 1, y + height - 1]";

describe.skipIf(!hasChrome())("网页上图表的颜色和 PPTX 里写的一样（真浏览器）", () => {
  let chrome: Chrome, session: string;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-chart-colours-chrome-"));
    session = await openPage(chrome);
  });
  afterAll(() => chrome?.close());

  async function open(blocks: readonly Block[]): Promise<void> {
    const dir = deckOf(blocks);
    ask(dir, "build");
    await chrome.call("Page.navigate", { url: asUri(join(dir, "index.html")) }, session);
    await until("页面开好", () =>
      evaluate(
        chrome,
        session,
        `location.href.startsWith(${JSON.stringify(asUri(join(dir, "index.html")))}) && document.readyState === 'complete' && !!window.DECK`,
      ).catch(() => false),
    );
  }
  async function painted(id: string, spots: string): Promise<string[]> {
    const seen: string[][] = [];
    for (const lang of LANGS) {
      await evaluate(chrome, session, `window.DECK.show(0, ${JSON.stringify(lang)})`);
      const { lost, colours } = (await evaluate(
        chrome,
        session,
        `(${PAINTED})(${JSON.stringify(id)}, ${JSON.stringify(lang)}, ${spots})`,
      )) as Painted;
      expect([id, lang, "找不到自己那份渐变的图形", lost]).toEqual([
        id,
        lang,
        "找不到自己那份渐变的图形",
        0,
      ]);
      seen.push(colours.map(named));
    }
    expect([id, seen[1]]).toEqual([id, seen[0]]);
    return seen[0]!;
  }

  test("径向渐变从每根柱子、每块饼、整片面积自己的正中往外，直的渐变从自己的左边到右边；两种语言各用各的", async () => {
    await open([
      chart("bar-radial", "bar", { fill: RADIAL }),
      chart("pie-radial", "pie", { fill: RADIAL }),
      chart("area-radial", "area", { fill: RADIAL }),
      chart("bar-straight", "bar", { fill: STRAIGHT }),
      chart("area-straight", "area", { fill: STRAIGHT }),
      chart("pie-point", "pie", { points: [{ index: 0, fill: RADIAL }] }),
      chart("lying", "bar", { fill: RADIAL }, { horizontal: true }),
    ]);
    expect(
      await painted("bar-radial", inFigures("rect", `[${MIDDLE}, ${TOP_LEFT}, ${LEFT}]`)),
    ).toEqual(["红", "蓝", "蓝", "红", "蓝", "蓝", "红", "蓝", "蓝"]);
    expect(await painted("lying", inFigures("rect", `[${MIDDLE}, ${RIGHT}]`))).toEqual([
      "红",
      "蓝",
      "红",
      "蓝",
      "红",
      "蓝",
    ]);
    expect(await painted("pie-radial", inFigures("path", `[${MIDDLE}]`))).toEqual([
      "红",
      "红",
      "红",
    ]);
    expect(await painted("pie-radial", `svg => [[150.6, 11.6], [149.4, 11.6]]`)).toEqual([
      "蓝",
      "蓝",
    ]);
    expect((await painted("pie-point", inFigures("path", `[${MIDDLE}]`)))[0]).toBe("红");
    expect(
      await painted("area-radial", inFigures("path", `[${MIDDLE}, ${LEFT}, ${RIGHT}]`)),
    ).toEqual(["红", "蓝", "蓝"]);
    expect(await painted("bar-straight", inFigures("rect", `[${LEFT}, ${RIGHT}]`))).toEqual([
      "红",
      "蓝",
      "红",
      "蓝",
      "红",
      "蓝",
    ]);
    expect(await painted("area-straight", inFigures("path", `[${LEFT}, ${RIGHT}]`))).toEqual([
      "红",
      "蓝",
    ]);
  }, 90_000);

  test("单独上色的点：柱子、饼图的块和环形图的块变色，折线是走到这个点的那一段变色，面积图不变", async () => {
    const lit = { fill: "#00FF00", points: [{ index: 1, fill: "#FF0000" }] },
      SEGMENTS = `svg => { const dots = [...svg.querySelectorAll(':scope > circle')].map(n => [n.cx.baseVal.value, n.cy.baseVal.value]); return dots.slice(1).map(([x, y], k) => [(x + dots[k][0]) / 2, (y + dots[k][1]) / 2]); }`,
      RING = `svg => [60, 180, 300].map(turn => [150 + 67 * Math.sin(turn * Math.PI / 180), 100 - 67 * Math.cos(turn * Math.PI / 180)])`;
    await open([
      chart("bar", "bar", lit),
      chart("line", "line", { ...lit, marker: { size: 2 } }),
      chart("area", "area", lit),
      chart("pie", "pie", lit),
      chart("doughnut", "doughnut", lit),
    ]);
    expect(await painted("bar", inFigures("rect", `[${MIDDLE}]`))).toEqual(["绿", "红", "绿"]);
    expect(await painted("line", SEGMENTS)).toEqual(["红", "绿"]);
    expect(await painted("area", inFigures("path", `[${LEFT}, ${MIDDLE}, ${RIGHT}]`))).toEqual([
      "绿",
      "绿",
      "绿",
    ]);
    expect(await painted("pie", RING)).toEqual(["绿", "红", "绿"]);
    expect(await painted("doughnut", RING)).toEqual(["绿", "红", "绿"]);
  }, 90_000);

  test("查稿每种语言说一次：哪个块、写的是多少、按多少画的；面积图上单独上的颜色也说不管用", () => {
    const dir = deckOf(OUT_OF_RANGE),
      lines = ask(dir, "check", "--lang", "zh");
    SAID.forEach((words, k) =>
      expect([words, lines.filter(line => line.includes(`blocks/${k}: ${words}`)).length]).toEqual([
        words,
        LANGS.length,
      ]),
    );
  }, 90_000);
});

const OUT_OF_RANGE = [
  chart("wide", "bar", {}, { bar_gap: 600 }),
  chart("tight", "column", {}, { bar_gap: -5 }),
  chart("dots", "line", { marker: { size: 100 } }),
  chart("tiny", "bar", { labels: { st: "0.5pt" } }),
  chart("whole", "area", { points: [{ index: 1, fill: "#FF0000" }] }),
];
const SAID = [
  "chart bar_gap must be 0 to 500, not 600; 500 was used",
  "chart bar_gap must be 0 to 500, not -5; 0 was used",
  "marker size must be 2 to 72, not 100; 72 was used",
  "chart font size must be 1 to 4000, not 0.5; 1 was used",
  "series points do not work on area; ignored",
];

test("超出范围的数收进范围，图在网页和 PPTX 里都画；拼装和转 PPT 各说一次", () => {
  const dir = deckOf(OUT_OF_RANGE),
    out = join(dir, "out.pptx"),
    built = ask(dir, "build"),
    turned = ask(dir, "pptx", "--lang", "zh", "-o", out);
  const said = (lines: readonly string[], words: string) =>
    lines.filter(line => line.includes(words)).length;
  SAID.forEach((words, k) =>
    expect([
      words,
      ...LANGS.map(lang => said(built, `画 ${lang} 网页时：[slide 1] blocks/${k}: ${words}`)),
      said(turned, `转 PPTX 时注意，[slide 1] blocks/${k}: ${words}`),
    ]).toEqual([words, 1, 1, 1]),
  );
  const files = unzipSync(readFileSync(out)),
    charts = Object.keys(files).filter(name => /^ppt\/charts\/chart\d+\.xml$/.test(name));
  expect(charts).toHaveLength(OUT_OF_RANGE.length);
  const xml = OUT_OF_RANGE.map((_, k) => strFromU8(files[`ppt/charts/chart${k + 1}.xml`]!));
  expect(xml.map(text => /<c:gapWidth val="(\d+)"/.exec(text)?.[1])).toEqual([
    "500",
    "0",
    undefined,
    undefined,
    undefined,
  ]);
});
