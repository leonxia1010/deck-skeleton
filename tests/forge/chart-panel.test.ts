import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, tempDir, until } from "../harness.ts";
import { chartOf, everyKind, exported, KINDS, plain, put, SALES } from "./charts.ts";
import { Desk, META, Tab } from "./desk.ts";
import { LANGS } from "./service.ts";

let chrome: Chrome, tab: Tab;
const text = (desk: Desk) => readFileSync(join(desk.dir, SALES), "utf8");
const drawn = (id = "chart") =>
  tab.run(
    `[...window.DECK.current().el.querySelectorAll('.b[data-id="${id}"] text')].map(n => n.textContent)`,
  ) as Promise<string[]>;

async function open(id = "chart"): Promise<void> {
  await tab.go("sales");
  await tab.pick(id);
  await tab.ui.openPanel("format");
}
async function fill(field: Parameters<Tab["ui"]["focusChart"]>[0], words: string): Promise<void> {
  await tab.ui.focusChart(field);
  if (words)
    await tab.run(`void document.execCommand('insertText', false, ${JSON.stringify(words)})`);
  else await tab.press("Backspace");
  await tab.key("Enter");
}
async function save(): Promise<void> {
  await tab.save();
  await tab.saved();
}
const changes = async (desk: Desk): Promise<Record<string, unknown>[]> => {
  const res = await fetch(`${desk.url}api/changes`);
  return ((await res.json()) as { changes: Record<string, unknown>[] }).changes;
};

describe.skipIf(!hasChrome())("在属性面板里改图表（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-chart-chrome-"));
    tab = await Tab.open(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });
  const withChart = (run: (desk: Desk) => Promise<void>, prepare: (dir: string) => void) =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      try {
        await run(desk);
      } finally {
        await tab.run(`window.DECK.ed.discard()`);
      }
    }, prepare);

  test("每种图在面板里改一个数：页面、forge 文件、PPTX 三处一样；一处一条历史，全撤掉一个字节不差", () =>
    withChart(async desk => {
      const before = text(desk);
      for (const [k, id] of KINDS.entries()) {
        await open(id);
        await fill([2, 1], `${41.5 + k}`);
        expect([
          id,
          (await drawn(id)).includes(`${41.5 + k}`),
          (await tab.ui.chartGrid())[2]![1],
        ]).toEqual([id, true, `${41.5 + k}`]);
      }
      expect([await tab.unsaved(), text(desk)]).toEqual([5, before]);
      await save();
      const { charts } = exported(desk.dir);
      for (const [k, id] of KINDS.entries()) {
        expect([id, chartOf(desk.dir, id).data.table[2][1], charts[k]!.values[0]![1]]).toEqual([
          id,
          41.5 + k,
          41.5 + k,
        ]);
      }
      expect((await changes(desk)).map(change => change.block)).toEqual([...KINDS]);
      for (const _ of KINDS) expect((await desk.post("undo", {})).status).toBe(200);
      expect(text(desk)).toBe(before);
    }, everyKind));

  test("加一个类别，光标就在它的名字上；删一组数；图跟着变，没存之前 ⌘Z 一步一步撤", () =>
    withChart(
      async desk => {
        const before = text(desk);
        await open();
        expect(await tab.ui.chartGrid()).toEqual([
          ["季度", "直营", "加盟"],
          ["一季度", "21", "32"],
          ["二季度", "23", "34"],
          ["三季度", "25", "36"],
        ]);
        await tab.ui.pressChart("加一个类别");
        await until("光标到了新类别上", async () => (await tab.ui.chartFocus()) === "类别 4");
        await tab.run(`void document.execCommand('insertText', false, "四季度")`);
        await tab.key("Enter");
        await fill([4, 1], "27");
        expect(await drawn()).toEqual(expect.arrayContaining(["四季度", "直营", "加盟"]));
        await tab.ui.pressChart("删掉「直营」这组数");
        await tab.settled();
        expect(await tab.ui.chartGrid()).toEqual([
          ["季度", "加盟"],
          ["一季度", "32"],
          ["二季度", "34"],
          ["三季度", "36"],
          ["四季度", ""],
        ]);
        expect(await drawn()).not.toContain("直营");
        await save();
        const [chart] = exported(desk.dir).charts;
        expect([chart!.names, chart!.categories, chart!.values]).toEqual([
          ["加盟"],
          ["一季度", "二季度", "三季度", "四季度"],
          [[32, 34, 36, null]],
        ]);
        expect((await changes(desk)).map(change => change.what)).toEqual([
          "加类别「类别 4」",
          "类别「类别 4」改名「四季度」",
          "「四季度」的「直营」从 空 改成 27",
          "删掉「直营」这组数",
        ]);
        for (let k = 0; k < 4; k++) await desk.post("undo", {});
        expect(text(desk)).toBe(before);
        await tab.visit(desk.url);
        await open();
        await tab.ui.pressChart("加一组数");
        await until("光标到了新的一组上", async () => (await tab.ui.chartFocus()) === "第 3 组");
        await tab.key("Enter");
        await tab.key("z", META);
        expect([(await tab.ui.chartGrid())[0], await tab.unsaved()]).toEqual([
          ["季度", "直营", "加盟"],
          0,
        ]);
      },
      dir => put(dir, plain()),
    ));

  test("填得不对，那一行下面当场说为什么，数变回原来的，什么都没记；改对了那句话就没了", () =>
    withChart(
      async desk => {
        const before = text(desk);
        await open();
        await fill([2, 1], "-3");
        expect(await tab.ui.chartRefusal()).toEqual({
          says: "饼图画不了负数，「二季度」是 -3。改成 0 或正数，或者用别的图",
          under: ["二季度", "23"],
        });
        await fill([3, 1], "很多");
        expect(await tab.ui.chartRefusal()).toEqual({
          says: "「很多」不是数字。这里只填数字，单位写在「单位」里",
          under: ["三季度", "25"],
        });
        expect([await tab.unsaved(), await tab.ui.chartGrid(), text(desk)]).toEqual([
          0,
          [
            ["季度", "直营"],
            ["一季度", "21"],
            ["二季度", "23"],
            ["三季度", "25"],
          ],
          before,
        ]);
        await fill([3, 1], "26");
        expect([await tab.ui.chartRefusal(), await tab.unsaved()]).toEqual([null, 1]);
        await tab.ui.pressChart("柱状图");
        await tab.settled();
        await fill([2, 1], "-3");
        expect([await tab.ui.chartRefusal(), (await tab.ui.chartGrid())[2]]).toEqual([
          null,
          ["二季度", "-3", "34"],
        ]);
        await tab.ui.pressChart("环形图");
        expect((await tab.ui.chartRefusal())!.says).toBe(
          "环形图画不了负数，「二季度」是 -3。改成 0 或正数，或者用别的图",
        );
        await tab.run(`window.DECK.ed.discard()`);
        expect(text(desk)).toBe(before);
      },
      dir => put(dir, plain({ type: "pie" })),
    ));

  test("每种图只给用得上的：饼图只有一组数，没有加一组、删一组；只剩一个类别时没有删类别", () =>
    withChart(
      async () => {
        await open();
        expect(await tab.ui.sections()).toEqual(["图表", "数据", "位置和大小", "给谁看"]);
        expect(await tab.ui.chartButtons()).toEqual([
          "柱状图 ✓",
          "折线图",
          "面积图",
          "饼图",
          "环形图",
          "在图上标出每个数",
          "加一个类别",
          "删掉「直营」这组数",
          "删掉「加盟」这组数",
          "加一组数",
          "删掉类别「一季度」",
          "删掉类别「二季度」",
          "删掉类别「三季度」",
        ]);
        await tab.ui.pressChart("饼图");
        await tab.settled();
        for (const quarter of ["一季度", "二季度"]) {
          await tab.ui.pressChart(`删掉类别「${quarter}」`);
          await tab.settled();
        }
        expect(await tab.ui.chartGrid()).toEqual([
          ["季度", "直营"],
          ["三季度", "25"],
        ]);
        expect((await tab.ui.chartButtons()).slice(5)).toEqual(["在图上标出每个数", "加一个类别"]);
      },
      dir => put(dir, plain()),
    ));

  test("刻度写死的图填一个更大的数：柱子画得全，刻度那里变成「自动」；自己定的刻度装不下就当场说，截着的图一直说着", () =>
    withChart(
      async desk => {
        const tall = () =>
          tab.run(
            `[...window.DECK.current().el.querySelectorAll('.b[data-id="chart"] rect')].map(n => +n.getAttribute('height')).filter(h => h > 10)`,
          ) as Promise<number[]>;
        await open();
        expect(await tab.ui.chartScale()).toEqual(["0", "40"]);
        await fill([2, 1], "80");
        const [first, second] = await tall();
        expect(second! / first!).toBeCloseTo(80 / 21, 1);
        expect([
          await tab.ui.chartScale(),
          (await tab.ui.chartGrid())[2],
          await tab.ui.chartRefusal(),
        ]).toEqual([["0", "自动"], ["二季度", "80", "34"], null]);
        await fill("max", "50");
        expect([(await tab.ui.chartRefusal())!.says, await tab.ui.chartScale()]).toEqual([
          "刻度只到 50，画不全：「二季度」是 80。填大一点，或者清空，让它按数自己定",
          ["0", "自动"],
        ]);
        await fill("max", "100");
        expect([
          await tab.ui.chartRefusal(),
          await tab.ui.chartScale(),
          (await drawn()).includes("100"),
        ]).toEqual([null, ["0", "100"], true]);
        await fill("min", "");
        expect(await tab.ui.chartScale()).toEqual(["自动", "100"]);
        await save();
        expect(LANGS.map(lang => chartOf(desk.dir, "chart", lang).axes)).toEqual([
          { y: { max: 100 } },
          { y: { max: 100 } },
        ]);
        expect(exported(desk.dir).charts[0]!.axis).toContain('<c:max val="100');
        put(desk.dir, plain({ axes: { y: { max: 35 } } }));
        await tab.visit(desk.url);
        await open();
        expect((await tab.ui.chartRefusal())!.says).toBe(
          "刻度只到 35，画不全：「三季度」是 36。填大一点，或者清空，让它按数自己定",
        );
        await tab.ui.pressChart("饼图");
        await tab.settled();
        expect([await tab.ui.chartScale(), await tab.ui.chartRefusal()]).toEqual([[], null]);
      },
      dir => put(dir, plain({ axes: { y: { min: 0, max: 40 } } })),
    ));

  test("百分数换单位：图上只换后面的字，格子里的数跟图上一样", () =>
    withChart(
      async () => {
        await open();
        await fill("unit", "万元");
        expect([await drawn(), await tab.ui.chartGrid()]).toEqual([
          expect.arrayContaining(["45万元", "50万元"]),
          [
            ["季度", "直营"],
            ["一季度", "45"],
            ["二季度", "50"],
          ],
        ]);
      },
      dir =>
        put(
          dir,
          plain({
            series: [{ value: "直营", labels: true }],
            data: {
              table: [
                ["季度", "直营"],
                ["一季度", 0.45],
                ["二季度", 0.5],
              ],
              col_formats: ["", "0%"],
            },
          }),
        ),
    ));

  test("格子排得齐、放得下数；多到放不下就能横着滚", () =>
    withChart(
      async () => {
        await open();
        const narrow = async () => {
          const [head, ...rows] = await tab.ui.chartColumns();
          for (const row of rows) expect(row).toEqual(head!);
          return Math.min(...head!.map(([, width]) => width));
        };
        expect(await narrow()).toBeGreaterThanOrEqual(64);
        for (let k = 0; k < 4; k++) {
          await tab.ui.pressChart("加一组数");
          await tab.settled();
        }
        expect(await narrow()).toBeGreaterThanOrEqual(64);
        expect(
          await tab.run(
            `(() => { const grid = document.querySelector('#rv .fe-chart-grid'); return grid.scrollWidth > grid.clientWidth; })()`,
          ),
        ).toBe(true);
      },
      dir => put(dir, plain()),
    ));

  test("双击画不出来的图表：说明在页面上改不了", () =>
    withChart(
      async () => {
        await tab.go("sales");
        await tab.run(
          `window.DECK.current().el.querySelector('.b[data-id="chart"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
        );
        expect(await tab.ui.shownToast()).toBe("这张图在页面上改不了，写成一条意见让 AI 改");
        await open();
        expect(await tab.ui.sections()).toEqual(["位置和大小", "给谁看"]);
      },
      dir => put(dir, plain({ type: "scatter" })),
    ));

  test("单位、标数、名字：图上马上看得到；存好以后两种语言都标数，单位和名字只改这一种", () =>
    withChart(
      async desk => {
        await open();
        await fill("unit", "万元");
        await tab.ui.pressChart("在图上标出每个数");
        await tab.settled();
        await fill([0, 2], "代理");
        expect(await drawn()).toEqual(expect.arrayContaining(["21万元", "40万元", "代理"]));
        await save();
        expect(LANGS.map(lang => chartOf(desk.dir, "chart", lang).series)).toEqual([
          [
            { value: "直营", labels: true },
            { value: "代理", labels: true },
          ],
          [
            { value: "直营", labels: true },
            { value: "加盟", labels: true },
          ],
        ]);
        expect((await changes(desk)).map(({ what, sync }) => [what, sync])).toEqual([
          ["单位改成「万元」", ["en"]],
          ["标出数", []],
          ["「加盟」这组数改名「代理」", ["en"]],
        ]);
        await fill("unit", "");
        expect(await drawn()).toEqual(expect.arrayContaining(["21", "40"]));
      },
      dir => put(dir, plain()),
    ));

  test("双击图表，右边打开它的属性；正在打的数还没确认就点别的按钮，先记下这个数", () =>
    withChart(
      async () => {
        await tab.go("sales");
        await tab.run(
          `window.DECK.current().el.querySelector('.b[data-id="chart"] rect').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`,
        );
        expect([
          await tab.ui.picked(),
          await tab.ui.tabOn(),
          (await tab.ui.chartGrid()).length,
        ]).toEqual(["chart", "属性", 4]);
        await tab.ui.focusChart([3, 1]);
        await tab.run(`void document.execCommand('insertText', false, "99")`);
        await tab.ui.pressChart("删掉类别「一季度」");
        await tab.settled();
        expect(await tab.ui.chartGrid()).toEqual([
          ["季度", "直营", "加盟"],
          ["二季度", "23", "34"],
          ["三季度", "99", "36"],
        ]);
        expect(await tab.unsaved()).toBe(2);
      },
      dir => put(dir, plain()),
    ));
});
