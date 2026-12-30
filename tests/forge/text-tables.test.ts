import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Element } from "@xmldom/xmldom";
import { unzipSync } from "fflate";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { EMU, find, findAll, parse } from "../forge.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir } from "../harness.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");
const BOX = [100, 100, 300, 120];
const table = (rows: unknown[], more: object = {}) => ({
  id: "t",
  table: rows,
  bbox: BOX,
  col_widths: [100, 100, 100],
  row_heights: [40, 40, 40],
  st: "12pt",
  ...more,
});
const M = { merged: true };
const PLAIN = [
  ["甲", "乙", "丙"],
  ["丁", "戊", "己"],
  ["庚", "辛", "壬"],
];
const [, SECOND, LAST] = PLAIN;

const TABLES: Record<string, object[]> = {
  right: [
    table([
      [{ text: "甲", colspan: 2 }, M, { text: "丙", rowspan: 2 }],
      ["丁", { text: "戊", bw_bottom: 3 }, M],
      LAST,
    ]),
  ],
  crossing: [
    table([["甲", { text: "乙", rowspan: 2 }, "丙"], [{ text: "丁", colspan: 2 }, M, "己"], LAST]),
  ],
  covered: [table([[{ text: "甲", colspan: 2 }, "盖住的字", "丙"], SECOND, LAST])],
  coveredBlank: [table([[{ text: "甲", colspan: 2 }, "", "丙"], SECOND, LAST])],
  coveredLine: [
    table([[{ text: "甲", colspan: 2 }, { text: "", bw_bottom: 4 }, "丙"], SECOND, LAST]),
  ],
  coveredSpan: [
    table([[{ text: "甲", colspan: 2 }, { text: "盖住的字", rowspan: 2 }, "丙"], SECOND, LAST]),
  ],
  outside: [table([["甲", "乙", { text: "丙", colspan: 2 }], SECOND, LAST])],
  zeroSpan: [table([["甲", { text: "乙", rowspan: 2, colspan: 0 }, "丙"], ["丁", M, "己"], LAST])],
  shortLists: [table(PLAIN, { col_widths: [50], row_heights: [10, 20, 30, 40] })],
  noHeights: [table(PLAIN, { row_heights: undefined })],
  ownGroup: [
    { id: "g", local_coord: true, bbox: BOX, group: [{ ...table(PLAIN), bbox: [0, 0, 300, 120] }] },
  ],
  nestedGroup: [
    { id: "g", local_coord: true, bbox: BOX, group: [{ id: "in", group: [table(PLAIN)] }] },
  ],
  looseGroup: [{ id: "g", group: [table(PLAIN)] }],
  boxlessGroup: [{ id: "g", local_coord: true, group: [table(PLAIN)] }],
};
const RAISED = {
  runs: [
    { text: "平" },
    { text: "高", baseline: 30 },
    { field: "page", baseline: 30 },
    { text: "平" },
    { field: "page", baseline: -25 },
    { field: "date", text: "三月", baseline: 30 },
    { field: "datetime", text: "四月", baseline: 30 },
    { field: "page" },
  ],
};
const PAGES: Record<string, object[]> = {
  ...TABLES,
  raised: [
    { id: "b", tbox: { runs: [{ text: "上\n下", baseline: 30 }] }, bbox: [50, 300, 600, 80] },
    { id: "w", tbox: RAISED, bbox: [50, 50, 600, 80], st: "24pt" },
    { id: "c", table: [[RAISED]], bbox: [50, 200, 600, 80], row_heights: [80], st: "24pt" },
  ],
};
const COVERED = `blocks/0/table/0/tr/1: a merged cell covers this cell, so its text is not drawn; write it as {"merged": true} or make the rowspan/colspan smaller`;
const BOXLESS = "a local_coord group needs a bbox; its children were placed as if it had none";
const NAMES = Object.keys(PAGES);

type Cell = readonly [text: string, x: number, y: number, width: number, height: number];
type Seen = Readonly<{ cells: Cell[]; line: number }>;
type Letters = readonly [text: string, size: number, lift: number];
type Told = Record<"build" | "check" | "pptx", string>;

const ON_PAGE = `Object.fromEntries([...document.querySelectorAll('.slide[data-page]')].map(slide => {
  slide.style.display = 'block';
  const home = slide.getBoundingClientRect(), scale = home.width / 960, tds = [...slide.querySelectorAll('td')];
  const cells = tds.filter(td => td.textContent).map(td => {
    const at = td.getBoundingClientRect();
    return [td.textContent, ...[at.left - home.left, at.top - home.top, at.width, at.height].map(v => Math.round(v / scale))];
  });
  const line = Math.max(0, ...tds.flatMap(td => ['Left', 'Right', 'Top', 'Bottom'].map(side => parseFloat(getComputedStyle(td)['border' + side + 'Width']) / 2)));
  const letters = [...slide.querySelectorAll('[data-id="w"], [data-id="c"]')].map(block => {
    const spans = [...block.querySelectorAll('[data-r]')], floor = spans[0].getBoundingClientRect().bottom;
    return spans.map(span => [span.textContent, parseFloat(getComputedStyle(span).fontSize) / 2, Math.sign(Math.round(floor - span.getBoundingClientRect().bottom))]);
  });
  return [slide.dataset.page.replace(/^\\d+-/, ''), { cells, line, letters }];
}))`;

let page: Record<string, Seen & { letters: Letters[][] }>,
  slides: Record<string, Element>,
  told: Record<string, Told>;

const words = (node: Element) =>
  findAll(node, ".//a:t")
    .map(t => t.textContent)
    .join("");
const size = (node: Element, name: string) => Number(node.getAttribute(name)) / EMU;
const sum = (sizes: number[], from: number, count: number) =>
  sizes.slice(from, from + count).reduce((all, one) => all + one, 0);

function cellsIn(frame: Element): Cell[] {
  const tbl = find(frame, "a:graphic/a:graphicData/a:tbl")!,
    corner = find(frame, "p:xfrm/a:off")!,
    rows = findAll(tbl, "a:tr"),
    widths = findAll(tbl, "a:tblGrid/a:gridCol").map(column => size(column, "w")),
    heights = rows.map(row => size(row, "h"));
  return rows.flatMap((row, r) =>
    findAll(row, "a:tc").flatMap((tc, c): Cell[] =>
      tc.hasAttribute("hMerge") || tc.hasAttribute("vMerge") || !words(tc)
        ? []
        : [
            [
              words(tc),
              size(corner, "x") + sum(widths, 0, c),
              size(corner, "y") + sum(heights, 0, r),
              sum(widths, c, Number(tc.getAttribute("gridSpan") ?? 1)),
              sum(heights, r, Number(tc.getAttribute("rowSpan") ?? 1)),
            ],
          ],
    ),
  );
}

function inPptx(slide: Element): Seen {
  const lines = ["a:lnL", "a:lnR", "a:lnT", "a:lnB"].flatMap(side =>
    findAll(slide, `.//${side}`).map(line => size(line, "w")),
  );
  return {
    cells: findAll(slide, ".//p:graphicFrame").flatMap(cellsIn),
    line: Math.max(0, ...lines),
  };
}

const PLACES: Cell[] = PLAIN.flatMap((row, r) =>
  row.map((text, c): Cell => [text, 100 + 100 * c, 100 + 40 * r, 100, 40]),
);
const gridOf = (sizes: Record<string, readonly [number, number] | null> = {}): Cell[] =>
  PLACES.flatMap(cell => {
    const [text, x, y, width, height] = cell,
      given = sizes[text];
    return given === null ? [] : [[text, x, y, ...(given ?? [width, height])] as Cell];
  });

function expectBoth(name: string, cells: Cell[], notice = "", line = 0): void {
  const { cells: shown, line: thickest } = page[name]!;
  expect({
    page: { cells: shown, line: thickest },
    pptx: inPptx(slides[name]!),
    told: told[name],
  }).toEqual({
    page: { cells, line },
    pptx: { cells, line },
    told: { build: notice, check: notice, pptx: notice },
  });
}

describe.skipIf(!hasChrome())("网页和 PPTX 照同一份稿子画出同样的字和表格", () => {
  beforeAll(async () => {
    const dir = tempDir("forge-text-tables-");
    copyDemo(dir);
    for (const file of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", file));
    NAMES.forEach((name, k) =>
      writeFileSync(
        join(dir, "pages", `${String(k + 1).padStart(2, "0")}-${name}.forge`),
        JSON.stringify({ master: false, zh: { title: name, blocks: PAGES[name] } }),
      ),
    );
    const config = JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
    delete config.master;
    writeFileSync(join(dir, "deck.forge"), JSON.stringify({ ...config, langs: ["zh"] }));
    const out = join(dir, "out.pptx");
    const run = (...args: string[]) => {
      const done = spawn([process.execPath, CLI, ...args], dir);
      expect([args[0], done.code, done.err]).toEqual([args[0], 0, ""]);
      return done.out.split("\n");
    };
    const heard: Record<keyof Told, string[]> = {
      build: run("build", dir),
      check: run("check", dir),
      pptx: run("pptx", dir, "-o", out),
    };
    told = Object.fromEntries(
      NAMES.map((name, k) => [
        name,
        Object.fromEntries(
          Object.entries(heard).map(([command, lines]) => [
            command,
            lines.flatMap(line => line.split(`[slide ${k + 1}] `).slice(1)).join("\n"),
          ]),
        ) as Told,
      ]),
    );
    const files = unzipSync(readFileSync(out));
    slides = Object.fromEntries(
      NAMES.map((name, k) => [name, parse(files[`ppt/slides/slide${k + 1}.xml`]!)]),
    );
    const chrome = Chrome.open(tempDir("forge-text-tables-chrome-"));
    try {
      const session = await openPage(chrome);
      await chrome.call("Page.navigate", { url: asUri(join(dir, "index.html")) }, session);
      await chrome.wait("Page.loadEventFired", session);
      await evaluate(chrome, session, "document.fonts.ready");
      page = await evaluate(chrome, session, ON_PAGE);
    } finally {
      await chrome.close();
    }
  }, 180_000);

  test("页码、日期和普通的字写了 baseline，网页上和 PPTX 里都抬高或放低；分行和段尾没有这个记号", () => {
    const n = String(NAMES.indexOf("raised") + 1),
      shown: Letters[] = [
        ["平", 24, 0],
        ["高", 16, 1],
        [n, 16, 1],
        ["平", 24, 0],
        [n, 16, -1],
        ["三月", 16, 1],
        ["四月", 16, 1],
        [n, 24, 0],
      ];
    expect(page.raised!.letters).toEqual([shown, shown]);
    const written = [
      ["r", "平", null],
      ["r", "高", "30000"],
      ["slidenum", n, "30000"],
      ["r", "平", null],
      ["slidenum", n, "-25000"],
      ["datetime1", "三月", "30000"],
      ["datetime1", "四月", "30000"],
      ["slidenum", n, null],
    ];
    const runs = findAll(slides.raised!, ".//a:t")
      .map(t => t.parentNode as Element)
      .map(run => [
        run.getAttribute("type") ?? "r",
        words(run),
        find(run, "a:rPr")!.getAttribute("baseline"),
      ]);
    expect(runs).toEqual([["r", "上", "30000"], ["r", "下", "30000"], ...written, ...written]);
    const others = [
      findAll(slides.raised!, ".//a:br").map(line => find(line, "a:rPr")!),
      findAll(slides.raised!, ".//a:endParaRPr"),
    ].map(marks => marks.map(mark => mark.getAttribute("baseline")));
    expect(others).toEqual([[null], [null, null, null]]);
  });

  test("合并写对的表格两边一样，不打印注意", () => {
    expectBoth("right", gridOf({ 甲: [200, 40], 乙: null, 丙: [100, 80], 己: null }), "", 3);
  });

  test("两处合并交叉：先写的照合并，后写的那一格不合并，两边打印同一条注意", () => {
    expectBoth(
      "crossing",
      gridOf({ 乙: [100, 80], 戊: null }),
      "blocks/0/table/1/tr/0: cells could not be merged: range contains one or more merged cells",
    );
  });

  test("被盖住的格没写 merged：两边都不画它的字，有字才打印注意；它自己写的合并不算", () => {
    const cells = gridOf({ 甲: [200, 40], 乙: null });
    expectBoth("covered", cells, COVERED);
    expectBoth("coveredSpan", cells, COVERED);
    expectBoth("coveredBlank", cells);
    for (const name of ["covered", "coveredSpan"])
      expect(words(slides[name]!)).not.toContain("盖住的字");
  });

  test("被盖住的格没写 merged：它写的边线两边都不画", () => {
    expectBoth("coveredLine", gridOf({ 甲: [200, 40], 乙: null }));
  });

  test("合并的行数、列数写成 0 当 1 算，两边一样", () => {
    expectBoth("zeroSpan", gridOf({ 乙: [100, 80], 戊: null }));
  });

  test("合并伸到表格外面：两边都不合并，打印同一条注意", () => {
    expectBoth(
      "outside",
      gridOf(),
      "blocks/0/table/0/tr/2: rowspan/colspan reaches outside the table; the cell was left unmerged",
    );
  });

  test("列宽、行高的个数不对：两边都平分，打印同样的注意", () => {
    expectBoth(
      "shortLists",
      gridOf(),
      [
        "blocks/0: col_widths must list 3 numbers; an even split was used instead",
        "blocks/0: row_heights must list 3 numbers; an even split was used instead",
      ].join("\n"),
    );
  });

  test("不写行高：两边都平分，都不打印注意", () => {
    expectBoth("noHeights", gridOf());
  });

  test("写了 local_coord 的组里的表格两边都不画，打印同一条注意；没写的组里照画", () => {
    const refused = "a table cannot be placed inside a PowerPoint group; skipped";
    expectBoth("ownGroup", [], `blocks/0/group/0: ${refused}`);
    expectBoth("nestedGroup", [], `blocks/0/group/0/group/0: ${refused}`);
    expectBoth("looseGroup", gridOf());
    expectBoth("boxlessGroup", gridOf(), `blocks/0: ${BOXLESS}`);
  });
});
