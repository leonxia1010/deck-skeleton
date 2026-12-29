import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanUp } from "../harness.ts";
import { chartOf, everyKind, exported, KINDS, plain, put, SALES } from "./charts.ts";
import { type Block, LANGS, named, ownRepo, rewrite, Service, SUMMARY } from "./service.ts";
import { deck as web, select } from "./web/web.ts";

afterAll(cleanUp);

type Edit = { key: string; value?: unknown; at?: number; cell?: number[]; edge?: string };
const edit = (deck: Service, change: Edit, more: Record<string, unknown> = {}) =>
  deck.change(SALES, "chart", { id: "chart", ...change, ...more });
const cells = (dir: string, id = "chart", lang = "zh") =>
  chartOf(dir, id, lang).data.table.map((row: any) => row.tr ?? row);

async function drawnWords(deck: Service, id = "chart", lang = "zh"): Promise<string[]> {
  const { body } = await deck.post("/api/preview", { file: SALES, ops: [] }),
    page = body.secs[LANGS.indexOf(lang as "zh")];
  return select(page, `.b[data-id="${id}"] text`).map(({ text }) => text);
}
async function undone(deck: Service, before: string): Promise<void> {
  expect((await deck.post("/api/undo")).status).toBe(200);
  expect(deck.text(SALES)).toBe(before);
}

describe("改图表的数", () => {
  test("每种图改一个数：页面上、forge 文件里、转出的 PPTX 和它带的表格里都是新的数；撤销一个字节不差", () =>
    Service.use(async deck => {
      const before = deck.text(SALES);
      for (const [k, id] of KINDS.entries()) {
        const done = await deck.change(SALES, "chart", {
          id,
          key: "cell",
          cell: [2, 1],
          value: 41.5 + k,
        });
        expect([id, done.status, done.body.error]).toEqual([id, 200, undefined]);
      }
      const { charts, said } = exported(deck.dir);
      expect(said).not.toContain("注意");
      for (const [k, id] of KINDS.entries()) {
        const value = 41.5 + k,
          words = await drawnWords(deck, id);
        expect([
          id,
          words.filter(word => word === `${value}`).length,
          words.includes("23"),
        ]).toEqual([id, 1, false]);
        for (const lang of LANGS)
          expect(cells(deck.dir, id, lang)[2]).toEqual(["二季度", value, 34]);
        expect([id, charts[k]!.values[0]]).toEqual([id, [21, value, 25]]);
        expect(charts[k]!.sheet).toContain(`<v>${value}</v>`);
      }
      const { changes } = (await deck.call("GET", "/api/changes")).body;
      expect(changes.map((c: Block) => [c.op, c.block, c.what, c.sync])).toEqual(
        KINDS.map((id, k) => ["chart", id, `「二季度」的「直营」从 23 改成 ${41.5 + k}`, []]),
      );
      for (const _ of KINDS) expect((await deck.post("/api/undo")).status).toBe(200);
      expect(deck.text(SALES)).toBe(before);
    }, everyKind));

  test("空着的格是空点：能填上，也能清空", () =>
    Service.use(
      async deck => {
        expect(
          (await edit(deck, { key: "cell", cell: [1, 2], value: null })).body.change.what,
        ).toBe("「一季度」的「加盟」从 32 改成 空");
        expect(cells(deck.dir)[1]).toEqual(["一季度", 21, null]);
        await edit(deck, { key: "cell", cell: [3, 2], value: 0 });
        expect(cells(deck.dir)[3]).toEqual(["三季度", null, 0]);
        expect(exported(deck.dir).charts[0]!.values).toEqual([
          [21, 23, null],
          [null, 34, 0],
        ]);
      },
      dir => {
        put(dir, plain());
        rewrite(dir, SALES, raw =>
          LANGS.forEach(
            lang => (named(raw[lang].blocks, "chart").chart.data.table[3] = ["三季度"]),
          ),
        );
      },
    ));

  test("换一种图，别的都留着；没写 type 的是柱状图；再换回来一样", () =>
    Service.use(
      async deck => {
        for (const [type, plot] of [
          ["line", 2],
          ["area", 2],
          ["pie", 1],
          ["doughnut", 2],
        ] as const) {
          const before = deck.text(SALES),
            done = await edit(deck, { key: "type", value: type });
          expect([done.status, chartOf(deck.dir, "chart", "en")]).toEqual([
            200,
            { ...plain(), type },
          ]);
          expect(exported(deck.dir).charts[0]!.values).toHaveLength(plot);
          await undone(deck, before);
        }
      },
      dir => {
        const { type: _, ...bare } = plain();
        put(dir, bare);
      },
    ));

  test("加一个类别、删一个类别：两种语言一起，转出来的图跟着变；单独上了色的点还挂在原来那个类别上", () =>
    Service.use(
      async deck => {
        const before = deck.text(SALES);
        expect((await edit(deck, { key: "category-add" })).body.change.what).toBe(
          "加类别「类别 4」",
        );
        expect(LANGS.map(lang => cells(deck.dir, "chart", lang)[4])).toEqual([
          ["类别 4", null, null],
          ["Category 4", null, null],
        ]);
        await edit(deck, { key: "cell", cell: [4, 1], value: 27 });
        const more = exported(deck.dir).charts[0]!;
        expect([more.categories, more.values]).toEqual([
          ["一季度", "二季度", "三季度", "类别 4"],
          [
            [21, 23, 25, 27],
            [32, 34, 36, null],
          ],
        ]);
        expect(await drawnWords(deck)).toContain("类别 4");
        const grown = deck.text(SALES);
        expect((await edit(deck, { key: "category-del", at: 1 })).body.change.what).toBe(
          "删掉类别「一季度」",
        );
        expect(LANGS.map(lang => chartOf(deck.dir, "chart", lang).series[0].points)).toEqual([
          [{ index: 1, fill: "#accent4" }],
          [{ index: 1, fill: "#accent4" }],
        ]);
        const less = exported(deck.dir).charts[0]!;
        expect([less.categories, less.values[0]]).toEqual([
          ["二季度", "三季度", "类别 4"],
          [23, 25, 27],
        ]);
        await undone(deck, grown);
        for (let k = 0; k < 2; k++) await deck.post("/api/undo");
        expect(deck.text(SALES)).toBe(before);
      },
      dir =>
        put(
          dir,
          plain({
            series: [
              {
                value: "直营",
                points: [
                  { index: 0, fill: "#accent3" },
                  { index: 2, fill: "#accent4" },
                ],
              },
              "加盟",
            ],
          }),
        ),
    ));

  test("删一组数、加一组数：列、格式、series 一起变，转出来的图跟着变；撤销一个字节不差", () =>
    Service.use(
      async deck => {
        const before = deck.text(SALES);
        expect((await edit(deck, { key: "series-del", at: 1 })).body.change.what).toBe(
          "删掉「直营」这组数",
        );
        for (const lang of LANGS)
          expect(chartOf(deck.dir, "chart", lang)).toEqual({
            type: "bar",
            series: [{ value: "加盟", fill: "#accent2", labels: { st: "9pt" } }],
            data: {
              table: [
                ["季度", "加盟"],
                ["一季度", 32],
                ["二季度", 34],
                ["三季度", 36],
              ],
              col_formats: ["", "0.0"],
              col_types: ["text", "number"],
            },
          });
        const fewer = exported(deck.dir).charts[0]!;
        expect([fewer.names, fewer.values]).toEqual([["加盟"], [[32, 34, 36]]]);
        expect(await drawnWords(deck)).not.toContain("直营");
        const less = deck.text(SALES);
        expect((await edit(deck, { key: "series-add" })).body.change.what).toBe(
          "加一组数「第 2 组」",
        );
        expect(chartOf(deck.dir, "chart", "en").series.at(-1)).toEqual({
          value: "Series 2",
          labels: { st: "9pt" },
        });
        const added = deck.text(SALES);
        await edit(deck, { key: "cell", cell: [2, 2], value: 7 });
        const more = exported(deck.dir).charts[0]!;
        expect([more.names, more.values, more.formats, more.labelled]).toEqual([
          ["加盟", "第 2 组"],
          [
            [32, 34, 36],
            [null, 7, null],
          ],
          ["0.0", "0.0"],
          [true, true],
        ]);
        await undone(deck, added);
        await undone(deck, less);
        await undone(deck, before);
      },
      dir =>
        put(
          dir,
          plain({
            series: [
              { value: "直营", labels: true },
              { value: "加盟", fill: "#accent2", labels: { st: "9pt" } },
            ],
            data: {
              table: plain().data.table,
              col_formats: ["", "0", "0.0"],
              col_types: ["text", "number", "number"],
            },
          }),
        ),
    ));

  test("没写 series 的也能加、能删；按位置取列的 series，加删以后每组还是原来那几个数", () =>
    Service.use(
      async deck => {
        await edit(deck, { key: "series-add" });
        expect([chartOf(deck.dir).series, cells(deck.dir)[0]]).toEqual([
          undefined,
          ["季度", "直营", "加盟", "第 3 组"],
        ]);
        await edit(deck, { key: "series-del", at: 2 });
        expect(exported(deck.dir).charts[0]!.names).toEqual(["直营", "第 3 组"]);
        put(deck.dir, plain({ series: ["一店", { fill: "#accent5" }] }));
        expect(exported(deck.dir).charts[0]!.names).toEqual(["一店", "加盟"]);
        await edit(deck, { key: "series-del", at: 1 });
        expect(chartOf(deck.dir).series).toEqual([{ fill: "#accent5", value: "加盟" }]);
        expect(exported(deck.dir).charts[0]!.values).toEqual([[32, 34, 36]]);
      },
      dir => put(dir, plain()),
    ));

  test("改名字只改这一种语言，记着另一种等同步；series 里的名字和图例跟着改", () =>
    Service.use(
      async deck => {
        const english = deck.text(SALES).split('"en"')[1]!;
        expect(
          (await edit(deck, { key: "cell", cell: [0, 2], value: "代理" })).body.change.what,
        ).toBe("「加盟」这组数改名「代理」");
        expect(
          (await edit(deck, { key: "cell", cell: [1, 0], value: "Q1" })).body.change.what,
        ).toBe("类别「一季度」改名「Q1」");
        expect(chartOf(deck.dir).series).toEqual(["直营", { value: "代理", fill: "#accent3" }]);
        const { categories, names, values } = exported(deck.dir).charts[0]!;
        expect([categories[0], names, values[1]]).toEqual(["Q1", ["直营", "代理"], [32, 34, 36]]);
        expect(await drawnWords(deck)).toEqual(expect.arrayContaining(["Q1", "代理"]));
        expect(deck.text(SALES).split('"en"')[1]).toBe(english);
        const { changes } = (await deck.call("GET", "/api/changes")).body;
        expect(changes.map((c: Block) => c.sync)).toEqual([["en"], ["en"]]);
        expect(deck.text("review/changes.md")).toContain("待同步：en");
      },
      dir => put(dir, plain({ series: ["直营", { value: "加盟", fill: "#accent3" }] })),
    ));

  test("单位：轴和标签上都有，PPTX 里也是；清掉就没有；原来的小数位留着", () =>
    Service.use(
      async deck => {
        expect((await edit(deck, { key: "unit", value: "万元" })).body.change.what).toBe(
          "单位改成「万元」",
        );
        expect(await drawnWords(deck)).toEqual(
          expect.arrayContaining(["40万元", "21万元", "32.0万元"]),
        );
        const chart = exported(deck.dir).charts[0]!;
        expect(chart.formats).toEqual(['General"万元"', '0.0"万元"']);
        expect((await deck.call("GET", "/api/changes")).body.changes[0].sync).toEqual(["en"]);
        expect((await edit(deck, { key: "unit", value: "" })).body.change.what).toBe("去掉单位");
        expect(exported(deck.dir).charts[0]!.formats).toEqual(["General", "0.0"]);
        expect((await edit(deck, { key: "unit", value: "" })).body.change).toBe(null);
      },
      dir =>
        put(
          dir,
          plain({
            series: [
              { value: "直营", labels: true },
              { value: "加盟", labels: { format: "0.0" } },
            ],
            data: { table: plain().data.table, col_formats: ["", "", "0.0"] },
          }),
        ),
    ));

  test("标数：关掉再打开，标签自己的写法还在；没写 series 的也能打开", () =>
    Service.use(
      async deck => {
        const before = chartOf(deck.dir);
        expect((await edit(deck, { key: "labels", value: false })).body.change.what).toBe("不标数");
        expect([
          exported(deck.dir).charts[0]!.labelled,
          (await drawnWords(deck)).includes("23"),
        ]).toEqual([[false, false], false]);
        await edit(deck, { key: "labels", value: true });
        expect([chartOf(deck.dir), exported(deck.dir).charts[0]!.labelled]).toEqual([
          before,
          [true, true],
        ]);
        put(deck.dir, plain());
        expect((await edit(deck, { key: "labels", value: false })).body.change).toBe(null);
        await edit(deck, { key: "labels", value: true });
        expect(exported(deck.dir).charts[0]!.labelled).toEqual([true, true]);
      },
      dir =>
        put(
          dir,
          plain({
            series: [
              { value: "直营", labels: true },
              { value: "加盟", labels: { st: "9pt", position: "inside" } },
            ],
          }),
        ),
    ));
});

describe("图表改不成的时候", () => {
  const PIE = {
    ...plain({ type: "pie" }),
    data: {
      table: [
        ["季度", "直营"],
        ["一季度", 21],
        ["二季度", 23],
      ],
    },
  };
  test("画不出来的数和名字不收，说清为什么，文件不动", () =>
    Service.use(async deck => {
      const refused: [Block, Edit, string][] = [
        [
          PIE,
          { key: "cell", cell: [2, 1], value: -3 },
          "饼图画不了负数，「二季度」是 -3。改成 0 或正数，或者用别的图",
        ],
        [
          PIE,
          { key: "cell", cell: [2, 1], value: "很多" },
          "「很多」不是数字。这里只填数字，单位写在「单位」里",
        ],
        [PIE, { key: "series-del", at: 1 }, "图里至少要有一组数。要删整张图，选中它按 Delete"],
        [
          plain({
            data: {
              table: [
                ["季度", "直营"],
                ["一季度", -1],
                ["二季度", -2],
              ],
            },
          }),
          { key: "type", value: "doughnut" },
          "环形图画不了负数，「一季度」是 -1，「二季度」是 -2。改成 0 或正数，或者用别的图",
        ],
        [
          plain({
            data: {
              table: [
                ["季度", "直营"],
                ["一季度", 1],
              ],
            },
          }),
          { key: "category-del", at: 1 },
          "图里至少要有一个类别。要删整张图，选中它按 Delete",
        ],
        [
          plain(),
          { key: "cell", cell: [0, 1], value: "加盟" },
          "已经有一组数叫「加盟」了，换一个名字",
        ],
        [
          plain(),
          { key: "cell", cell: [0, 1], value: "季度" },
          "「季度」是类别那一列的名字，这组数换一个名字",
        ],
        [plain(), { key: "cell", cell: [0, 1], value: " " }, "每组数都要有名字"],
        [plain(), { key: "unit", value: '"寸"' }, "单位里不能有英文双引号"],
        [plain(), { key: "unit", value: "元".repeat(300) }, "单位太长了，写短一点"],
        [
          plain(),
          { key: "cell", cell: [9, 1], value: 1 },
          "图表里已经没有这一格了，等页面换上新内容再改",
        ],
        [
          plain({ type: "scatter" }),
          { key: "labels", value: true },
          "这张图的写法有地方不对，画不出来。写成一条意见，让 AI 改好",
        ],
      ];
      for (const [chart, change, why] of refused) {
        put(deck.dir, chart);
        const before = deck.text(SALES),
          done = await edit(deck, change);
        expect([change, done.status, done.body.error]).toEqual([change, 409, why]);
        expect(deck.text(SALES)).toBe(before);
        const { body } = await deck.post("/api/preview", {
          file: SALES,
          ops: [{ file: SALES, lang: "zh", id: "chart", op: "chart", ...change }],
        });
        expect(body.failed).toEqual({ at: 0, error: why });
      }
    }));

  test("写得不成样子的请求不收（400），不是图表的块不收（409）", () =>
    Service.use(async deck => {
      const before = deck.text(SALES);
      for (const change of [
        { key: "colour" },
        { key: "type", value: "radar" },
        { key: "cell", value: 1 },
        { key: "cell", cell: [1], value: 1 },
        { key: "cell", cell: [1, 1] },
        { key: "labels", value: "yes" },
        { key: "category-del" },
        { key: "series-del", at: 0 },
      ]) {
        expect([change, (await edit(deck, change)).status]).toEqual([change, 400]);
      }
      expect(
        (await deck.change(SUMMARY, "chart", { id: "title", key: "labels", value: true })).status,
      ).toBe(409);
      expect(deck.text(SALES)).toBe(before);
    }));

  test("手写的饼图里本来就有负数：一个一个改得好，别的也照样能改，只是不能再多一个", () =>
    Service.use(
      async deck => {
        expect((await edit(deck, { key: "cell", cell: [3, 0], value: "下半年" })).status).toBe(200);
        expect((await edit(deck, { key: "cell", cell: [1, 1], value: -5 })).status).toBe(409);
        expect((await edit(deck, { key: "cell", cell: [2, 1], value: 5 })).status).toBe(200);
        expect((await edit(deck, { key: "cell", cell: [3, 1], value: 6 })).status).toBe(200);
        expect(cells(deck.dir)).toEqual([
          ["季度", "直营"],
          ["一季度", 21],
          ["二季度", 5],
          ["下半年", 6],
        ]);
      },
      dir =>
        put(dir, {
          type: "pie",
          data: {
            table: [
              ["季度", "直营"],
              ["一季度", 21],
              ["二季度", -3],
              ["三季度", -4],
            ],
          },
        }),
    ));

  test("两种语言的数不一样：改数只改这一种，记着等同步；行列对不上时不加不删", () =>
    Service.use(
      async deck => {
        await edit(deck, { key: "cell", cell: [1, 1], value: 50 });
        expect(LANGS.map(lang => cells(deck.dir, "chart", lang)[1][1])).toEqual([50, 2.1]);
        expect((await deck.call("GET", "/api/changes")).body.changes[0].sync).toEqual(["en"]);
        rewrite(deck.dir, SALES, raw => void named(raw.en.blocks, "chart").chart.data.table.pop());
        const before = deck.text(SALES),
          done = await edit(deck, { key: "category-add" });
        expect([done.status, done.body.error]).toEqual([
          409,
          "块 chart 的图表在 zh 和 en 里，类别或几组数不一样多，没改。先让 AI 把两边改成一样多",
        ]);
        expect(deck.text(SALES)).toBe(before);
      },
      dir => {
        put(dir, plain());
        rewrite(
          dir,
          SALES,
          raw => void (named(raw.en.blocks, "chart").chart.data.table[1][1] = 2.1),
        );
      },
    ));

  test("换了图以后再改数：撤掉换图，改过的数还在", () =>
    Service.use(
      async deck => {
        const type = (await edit(deck, { key: "type", value: "line" })).body.change.id;
        await edit(deck, { key: "cell", cell: [1, 1], value: 50 });
        expect((await deck.post("/api/undo", { id: type })).status).toBe(200);
        expect([chartOf(deck.dir).type, cells(deck.dir)[1][1]]).toEqual(["bar", 50]);
      },
      dir => put(dir, plain()),
    ));
});

describe("写死的刻度", () => {
  const sized = (y: Block, more: Block = {}): Block =>
    plain({
      axes: { y: { stroke: "none", ...y } },
      series: ["直营", "加盟"].map(value => ({ value, labels: true })),
      ...more,
    });
  const scale = (deck: Service, lang = "zh") => chartOf(deck.dir, "chart", lang).axes.y;
  const limits = (xml: string | undefined) =>
    ["min", "max"].map(edge =>
      Number(new RegExp(`<c:${edge} val="([^"]+)"`).exec(xml!)?.[1] ?? NaN),
    );
  const heights = async (deck: Service): Promise<number[]> => {
    const { body } = await deck.post("/api/preview", { file: SALES, ops: [] });
    return select(body.secs[0], `.b[data-id="chart"] rect`)
      .map(({ attrs }) => Number(attrs.height))
      .filter(height => height > 10);
  };

  test("填一个比写死的最大值还大的数：刻度放开，柱子画得全，网页和 PPTX 一样；撤销一个字节不差", () =>
    Service.use(
      async deck => {
        const before = deck.text(SALES);
        expect((await edit(deck, { key: "cell", cell: [2, 1], value: 80 })).body.change.what).toBe(
          "「二季度」的「直营」从 23 改成 80，刻度的最大值从 40 改成自动",
        );
        expect(LANGS.map(lang => scale(deck, lang))).toEqual([
          { stroke: "none", min: 0 },
          { stroke: "none", min: 0 },
        ]);
        const [first, second] = await heights(deck);
        expect(second! / first!).toBeCloseTo(80 / 21, 1);
        expect(limits(exported(deck.dir).charts[0]!.axis)).toEqual([0, NaN]);
        await undone(deck, before);
        await edit(deck, { key: "cell", cell: [2, 1], value: -8 });
        expect(scale(deck)).toEqual({ stroke: "none", max: 40 });
        await undone(deck, before);
        await edit(deck, { key: "cell", cell: [2, 1], value: 40 });
        expect(scale(deck)).toEqual({ stroke: "none", min: 0, max: 40 });
      },
      dir => put(dir, sized({ min: 0, max: 40 })),
    ));

  test("堆叠的柱子按摞起来的总数算；换成堆叠以后装不下，刻度也放开", () =>
    Service.use(
      async deck => {
        await edit(deck, { key: "cell", cell: [1, 1], value: 25 });
        expect(scale(deck)).toEqual({ stroke: "none", max: 61 });
        await edit(deck, { key: "cell", cell: [1, 1], value: 30 });
        expect(chartOf(deck.dir).axes.y).toEqual({ stroke: "none" });
        put(deck.dir, sized({ max: 40 }, { type: "line", stacked: true }));
        expect((await edit(deck, { key: "type", value: "bar" })).body.change.what).toBe(
          "换成柱状图，刻度的最大值从 40 改成自动",
        );
        put(deck.dir, sized({ max: 1 }, { stacked: "percent" }));
        await edit(deck, { key: "cell", cell: [1, 1], value: 500 });
        expect(scale(deck)).toEqual({ stroke: "none", max: 1 });
      },
      dir => put(dir, sized({ max: 61 }, { stacked: true })),
    ));

  test("刻度能改、能清空成自动，两种语言一起；清空后不留空壳", () =>
    Service.use(
      async deck => {
        const before = deck.text(SALES);
        expect((await edit(deck, { key: "axis", edge: "max", value: 60 })).body.change.what).toBe(
          "刻度的最大值从自动改成 60",
        );
        expect(LANGS.map(lang => chartOf(deck.dir, "chart", lang).axes)).toEqual([
          { y: { max: 60 } },
          { y: { max: 60 } },
        ]);
        expect(limits(exported(deck.dir).charts[0]!.axis)).toEqual([NaN, 60]);
        expect(await drawnWords(deck)).toEqual(expect.arrayContaining(["60"]));
        await edit(deck, { key: "axis", edge: "min", value: 20 });
        expect(limits(exported(deck.dir).charts[0]!.axis)).toEqual([20, 60]);
        await edit(deck, { key: "axis", edge: "min", value: null });
        expect((await edit(deck, { key: "axis", edge: "max", value: null })).body.change.what).toBe(
          "刻度的最大值从 60 改成自动",
        );
        expect([chartOf(deck.dir), deck.text(SALES)]).toEqual([plain(), before]);
        expect((await edit(deck, { key: "axis", edge: "max", value: null })).body.change).toBe(
          null,
        );
      },
      dir => put(dir, plain()),
    ));

  test("刻度装不下图里的数、写反了、不是数字，都不收", () =>
    Service.use(
      async deck => {
        const before = deck.text(SALES);
        for (const [edge, value, why] of [
          [
            "max",
            33,
            "刻度只到 33，画不全：「二季度」是 34，「三季度」是 36。填大一点，或者清空，让它按数自己定",
          ],
          [
            "min",
            22,
            "刻度从 22 开始，画不全：「一季度」是 21。填小一点，或者清空，让它按数自己定",
          ],
          ["max", 5, "刻度要从小到大写，现在最小值 10 不比最大值 5 小"],
          ["max", "很多", "「很多」不是数字。这里只填数字，单位写在「单位」里"],
        ] as const) {
          const done = await edit(deck, { key: "axis", edge, value });
          expect([edge, value, done.status, done.body.error]).toEqual([edge, value, 409, why]);
        }
        expect((await edit(deck, { key: "axis", edge: "left", value: 1 })).status).toBe(400);
        expect((await edit(deck, { key: "axis", edge: "max" })).status).toBe(400);
        expect(deck.text(SALES)).toBe(before);
      },
      dir => put(dir, plain({ axes: { y: { min: 10 } } })),
    ));

  test("手写的刻度本来就截着一根柱子：别的照样能改，刻度能放大一点，不能截得更多", () =>
    Service.use(
      async deck => {
        expect((await edit(deck, { key: "labels", value: false })).status).toBe(200);
        expect((await edit(deck, { key: "axis", edge: "max", value: 35.5 })).status).toBe(200);
        expect((await edit(deck, { key: "axis", edge: "max", value: 33 })).status).toBe(409);
        expect(scale(deck)).toEqual({ stroke: "none", max: 35.5 });
      },
      dir => put(dir, sized({ max: 35 })),
    ));

  test("最大值不在格子上时，刻度停在它下面一格，不画到图外面去", () => {
    const ticks = (horizontal: boolean, max: number) => {
      const {
        sections: [html],
      } = web([
        {
          chart: {
            type: "bar",
            horizontal,
            axes: { y: { min: 0, max } },
            data: {
              table: [
                ["k", "v"],
                ["q", 5],
              ],
            },
          },
          chart_engine: "mso",
          bbox: [0, 0, 280, 230],
          st: "10pt",
        },
      ]);
      return Math.max(
        ...select(html!, "text")
          .map(({ text }) => Number(text))
          .filter(Number.isFinite),
      );
    };
    expect([ticks(false, 15), ticks(true, 15), ticks(false, 7.5), ticks(false, 16)]).toEqual([
      14, 14, 7, 16,
    ]);
  });
});

describe("百分数的单位", () => {
  const SHARE = [
    ["季度", "直营", "加盟"],
    ["一季度", 0.45, 0.07],
    ["二季度", 0.5, 0.123],
  ];
  const share = (more: Block = {}, formats = ["", "0%", "0.0%"]): Block =>
    plain({
      data: { table: structuredClone(SHARE), col_formats: formats },
      series: ["直营", "加盟"].map(value => ({ value, labels: true })),
      ...more,
    });
  const numbers = async (deck: Service) =>
    (await drawnWords(deck)).filter(word => /^\d/.test(word));

  test("给百分数换单位，图上的数不变，只换后面的字：45% 变成 45万元，文件、页面、PPTX 都是 45", () =>
    Service.use(
      async deck => {
        const before = deck.text(SALES),
          was = await numbers(deck);
        expect(was).toEqual(expect.arrayContaining(["45%", "50%", "7.0%", "12.3%"]));
        expect((await edit(deck, { key: "unit", value: "万元" })).body.change.what).toBe(
          "单位改成「万元」，原来的 0.45 记成 45",
        );
        expect(await numbers(deck)).toEqual(was.map(word => word.replace("%", "万元")));
        expect(cells(deck.dir)).toEqual([
          ["季度", "直营", "加盟"],
          ["一季度", 45, 7],
          ["二季度", 50, 12.3],
        ]);
        const { formats, values, axis } = exported(deck.dir).charts[0]!;
        expect([formats, values]).toEqual([
          ['0"万元"', '0.0"万元"'],
          [
            [45, 50],
            [7, 12.3],
          ],
        ]);
        expect(axis).toContain('<c:max val="60');
        await edit(deck, { key: "unit", value: "%" });
        expect(await numbers(deck)).toEqual(was);
        await deck.post("/api/undo");
        await undone(deck, before);
        await edit(deck, { key: "unit", value: "" });
        expect(await numbers(deck)).toEqual(was.map(word => word.replace("%", "")));
        await undone(deck, before);
        await edit(deck, { key: "unit", value: "%以上" });
        expect([await numbers(deck), cells(deck.dir)]).toEqual([
          was.map(word => `${word}以上`),
          SHARE,
        ]);
      },
      dir => put(dir, share({ axes: { y: { max: 0.6 } } })),
    ));

  test("百分号只写在标签上的饼图也一样", () =>
    Service.use(
      async deck => {
        await edit(deck, { key: "unit", value: "万元" });
        expect(await numbers(deck)).toEqual(["45万元", "50万元"]);
        expect(exported(deck.dir).charts[0]!.values).toEqual([[45, 50]]);
      },
      dir =>
        put(dir, {
          type: "pie",
          series: [{ value: "直营", labels: { format: "0%" } }],
          data: { table: SHARE.map(row => row.slice(0, 2)) },
        }),
    ));

  test("一张图里又有金额又有百分数：单位只加在金额上，百分数还是百分数", () =>
    Service.use(
      async deck => {
        await edit(deck, { key: "unit", value: "万元" });
        expect(cells(deck.dir)).toEqual(SHARE);
        expect(exported(deck.dir).charts[0]!.formats).toEqual(['General"万元"', "0.0%"]);
      },
      dir => put(dir, share({}, ["", "", "0.0%"])),
    ));
});

describe("撤销带不回画不出来的图", () => {
  const COLUMN = {
    data: {
      table: [
        ["季度", "直营"],
        ["一季度", 21],
        ["二季度", 23],
      ],
    },
  };
  const id = async (done: ReturnType<typeof edit>) => (await done).body.change.id;

  test("单独撤更早的「换类型」，图里已经有负数：不撤，说清为什么；负数改掉以后就能撤", () =>
    Service.use(
      async deck => {
        const type = await id(edit(deck, { key: "type", value: "bar" }));
        await edit(deck, { key: "cell", cell: [2, 1], value: -3 });
        const before = deck.text(SALES),
          refused = await deck.post("/api/undo", { id: type });
        expect([refused.status, refused.body.error]).toEqual([
          409,
          "撤销以后 sales 这一页的图表画不对，没撤销：饼图画不了负数，「二季度」是 -3。改成 0 或正数，或者用别的图",
        ]);
        expect(deck.text(SALES)).toBe(before);
        await edit(deck, { key: "cell", cell: [2, 1], value: 3 });
        expect((await deck.post("/api/undo", { id: type })).status).toBe(200);
        expect([chartOf(deck.dir).type, cells(deck.dir)[2]]).toEqual(["pie", ["二季度", 3]]);
      },
      dir => put(dir, plain({ type: "pie", ...COLUMN })),
    ));

  test("外面写进一个负数以后按顺序撤销、重做，一样不带回来", () =>
    Service.use(
      async deck => {
        const minus = (value: number) =>
          deck.outside(SALES, raw =>
            LANGS.forEach(
              lang => (named(raw[lang].blocks, "chart").chart.data.table[2][1] = value),
            ),
          );
        await edit(deck, { key: "type", value: "bar" });
        minus(-3);
        expect((await deck.post("/api/undo")).status).toBe(409);
        minus(23);
        expect((await deck.post("/api/undo")).status).toBe(200);
        put(deck.dir, plain({ ...COLUMN }));
        await edit(deck, { key: "type", value: "doughnut" });
        await deck.post("/api/undo");
        minus(-3);
        expect((await deck.post("/api/redo")).body.error).toBe(
          "重做以后 sales 这一页的图表画不对，没重做：环形图画不了负数，「二季度」是 -3。改成 0 或正数，或者用别的图",
        );
      },
      dir => put(dir, plain({ type: "pie", ...COLUMN })),
    ));

  test("手写的稿子本来就是带负数的饼图：换过类型照样能撤回去，没记过的旧历史也能", () =>
    Service.use(
      async deck => {
        const before = deck.text(SALES);
        await edit(deck, { key: "type", value: "bar" });
        rewrite(deck.dir, "review/changes.json", history =>
          history.applied.forEach((change: Block) => delete change.flaws),
        );
        await undone(deck, before);
      },
      dir =>
        put(
          dir,
          plain({
            type: "pie",
            data: {
              table: [
                ["季度", "直营"],
                ["一季度", 21],
                ["二季度", -3],
              ],
            },
          }),
        ),
    ));

  const PIE = plain({
    type: "pie",
    data: {
      table: [
        ["季度", "直营"],
        ["一季度", 21],
        ["二季度", -3],
      ],
    },
  });
  const bad = (dir: string) => {
    ownRepo(dir);
    put(dir, PIE);
  };
  const pages = (deck: Service) =>
    readdirSync(join(deck.dir, "pages"))
      .sort()
      .map(f => `pages/${f}`);
  const all = (deck: Service) =>
    Object.fromEntries(pages(deck).map(file => [file, JSON.parse(deck.text(file))]));
  const forget = (deck: Service) =>
    rewrite(deck.dir, "review/changes.json", ({ applied, undone }) =>
      [...applied, ...undone].forEach((change: Block) => {
        delete change.flaws;
        delete change.restore?.patch.flaws;
      }),
    );
  const says = async (deck: Service, path: string) => {
    const { status, body } = await deck.post(path);
    return [status, body.error];
  };

  test.each<[string, string, (deck: Service) => Record<string, unknown>]>([
    ["删掉那张图", "delete", () => ({ id: "chart" })],
    ["删掉它所在的页", "page-del", deck => ({ pages: pages(deck) })],
  ])("0.23.0 里%s，升级后照样撤得回来，也能再重做", (_, op, more) =>
    Service.use(async deck => {
      const before = all(deck);
      expect((await deck.change(SALES, op, more(deck))).status).toBe(200);
      const after = all(deck);
      forget(deck);
      expect(await says(deck, "/api/undo")).toEqual([200, undefined]);
      expect(all(deck)).toEqual(before);
      expect(await says(deck, "/api/redo")).toEqual([200, undefined]);
      expect(all(deck)).toEqual(after);
    }, bad),
  );

  test("0.23.0 里复制了那一页又撤掉，升级后照样重做得了", () =>
    Service.use(async deck => {
      expect(
        (
          await deck.change("pages/09-again.forge", "page-copy", {
            of: SALES,
            pages: pages(deck),
            rev: await deck.rev(SALES),
          })
        ).status,
      ).toBe(200);
      const after = all(deck);
      expect((await deck.post("/api/undo")).status).toBe(200);
      forget(deck);
      expect(await says(deck, "/api/redo")).toEqual([200, undefined]);
      expect(all(deck)).toEqual(after);
    }, bad));

  test("0.23.0 里把有那张图的页退回到没有它的存档，升级后照样撤得回来", () =>
    Service.use(async deck => {
      await deck.call("GET", "/api/mtime");
      const { id } = (await deck.call("GET", "/api/archives")).body.timeline[0];
      put(deck.dir, PIE);
      await deck.call("GET", "/api/mtime");
      const before = all(deck);
      expect((await deck.post("/api/archive/restore", { id, page: "sales" })).status).toBe(200);
      forget(deck);
      expect(await says(deck, "/api/undo")).toEqual([200, undefined]);
      expect(all(deck)).toEqual(before);
    }, ownRepo));

  test("没记过的旧历史里，撤销会拼出一张以前没有过的坏图：照样不撤", () =>
    Service.use(
      async deck => {
        const type = await id(edit(deck, { key: "type", value: "bar" }));
        await edit(deck, { key: "cell", cell: [2, 1], value: -3 });
        await deck.change(SALES, "delete", { id: "chart" });
        forget(deck);
        expect(await says(deck, "/api/undo")).toEqual([200, undefined]);
        const refused = await deck.post("/api/undo", { id: type });
        expect([refused.status, refused.body.error]).toEqual([
          409,
          "撤销以后 sales 这一页的图表画不对，没撤销：饼图画不了负数，「二季度」是 -3。改成 0 或正数，或者用别的图",
        ]);
      },
      dir => put(dir, plain({ type: "pie", ...COLUMN })),
    ));
});
