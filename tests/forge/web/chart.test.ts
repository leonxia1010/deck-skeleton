import { describe, expect, test } from "bun:test";
import type { Json, JsonObject } from "../../../src/pptx/schema.ts";
import { deck, select } from "./web.ts";

describe("forge 画成网页：图表", () => {
  const data = {
    table: [
      ["Month", "A", "B"],
      ["Jan", 1, 2],
      ["Feb", 3, 4],
      ["Mar", 5, 6],
    ],
  };

  test("柱状图每个数一根柱子，图例列出系列", () => {
    const html = deck([
      { chart: { type: "column", data }, chart_engine: "mso", bbox: [0, 0, 300, 200] },
    ]).sections[0]!;
    const bars = select(html, "rect").filter(rect => Number(rect.attrs.width) > 10);
    expect(bars.map(bar => bar.attrs.fill)).toEqual([
      "var(--accent1)",
      "var(--accent1)",
      "var(--accent1)",
      "var(--accent2)",
      "var(--accent2)",
      "var(--accent2)",
    ]);
    expect(select(html, "text").map(text => text.text)).toEqual(
      expect.arrayContaining(["A", "B", "Jan", "Feb", "Mar"]),
    );
  });

  test("饼图每个数一块，数据标签按格式写", () => {
    const html = deck([
      {
        chart: {
          type: "pie",
          series: [{ value: "A", labels: { format: "0%" } }],
          data: {
            table: [
              ["k", "A"],
              ["x", 0.25],
              ["y", 0.75],
            ],
          },
        },
        chart_engine: "mso",
        bbox: [0, 0, 300, 200],
      },
    ]).sections[0]!;
    expect(select(html, "path").length).toBe(2);
    expect(select(html, "text").map(text => text.text)).toEqual(["x", "y", "25%", "75%"]);
  });

  test("数后面的单位写在格式码的引号里：轴和标签都带着它，写成引号里的百分号不乘 100，和 PowerPoint 一样", () => {
    const shown = (format: string, values: number[]) => {
      const html = deck([
        {
          chart: {
            type: "bar",
            series: [{ value: "A", labels: true }],
            data: {
              table: [["k", "A"], ...values.map((v, k) => [`q${k}`, v])],
              col_formats: ["", format],
            },
          },
          chart_engine: "mso",
          bbox: [0, 0, 300, 200],
          st: "8pt",
        },
      ]).sections[0]!;
      return {
        ticks: select(html, 'text[text-anchor="end"]').map(text => text.text),
        labels: select(html, 'text[text-anchor="middle"]')
          .map(text => text.text)
          .filter(text => !text.startsWith("q")),
      };
    };
    expect(shown('General"万元"', [8.2, 11])).toEqual({
      ticks: ["0万元", "2万元", "4万元", "6万元", "8万元", "10万元", "12万元"],
      labels: ["8.2万元", "11万元"],
    });
    expect(shown('"¥"General', [-8.25]).labels).toEqual(["-¥8.25"]);
    expect(shown('General"%"', [45]).labels).toEqual(["45%"]);
    expect(shown('0.0"%"', [45]).labels).toEqual(["45.0%"]);
    expect(shown("0%", [0.45]).labels).toEqual(["45%"]);
    expect(shown('#,##0.0" 0;k"', [1234.5]).labels).toEqual(["1,234.5 0;k"]);
    expect(shown("0.0;[Red]-0.0", [-2]).labels).toEqual(["-2.0"]);
  });

  test("折线图和面积图", () => {
    const html = deck([
      { chart: { type: "line", data }, chart_engine: "mso", bbox: [0, 0, 300, 200] },
      { chart: { type: "area", data }, chart_engine: "mso", bbox: [0, 0, 300, 200] },
    ]).sections[0]!;
    const paths = select(html, "path");
    expect(paths.filter(path => path.attrs.fill === "none").length).toBe(2);
    expect(paths.filter(path => path.attrs.d!.endsWith("Z")).length).toBe(2);
  });

  test("空着的点：折线断开，面积图落到 0，和 PPTX 里写的一样", () => {
    const path = (type: string, values: (number | null)[]) => {
      const html = deck([
        {
          chart: { type, data: { table: [["k", "v"], ...values.map((v, k) => [`q${k}`, v])] } },
          chart_engine: "mso",
          bbox: [0, 0, 300, 200],
        },
      ]).sections[0]!;
      return {
        d: select(html, "path")[0]!.attrs.d!,
        low: Number(select(html, 'text[text-anchor="end"]')[0]!.text),
      };
    };
    expect(path("line", [5, 6, null, 7, 8]).d.match(/[ML]/g)).toEqual(["M", "L", "M", "L"]);
    const { d, low } = path("area", [95, null, 99]),
      points = [...d.matchAll(/,([\d.]+)/g)].map(m => Number(m[1]));
    expect([low, points.length, points[1]]).toEqual([0, 5, points[3]!]);
  });

  test("纵轴的范围和间隔和 PowerPoint 自动定的一样：图越矮、字越大，格越少；数挤在一起时不从 0 起", () => {
    const ticks = (values: number[], height: number, font: number) => {
      const html = deck([
        {
          chart: {
            type: "bar",
            data: { table: [["k", "v"], ...values.map((v, i) => [`q${i}`, v])] },
          },
          chart_engine: "mso",
          bbox: [0, 0, 220, height],
          st: `${font}pt`,
        },
      ]).sections[0]!;
      return select(html, 'text[text-anchor="end"]').map(text => Number(text.text));
    };
    expect(ticks([2, 4, 9], 200, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(ticks([2, 4, 9], 100, 8)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(ticks([2, 4, 9], 100, 14)).toEqual([0, 5, 10]);
    expect(ticks([55, 60, 62], 100, 8)).toEqual([50, 52, 54, 56, 58, 60, 62, 64]);
    expect(ticks([95, 97, 99], 100, 8)).toEqual([92, 94, 96, 98, 100]);
    expect(ticks([-5, 3, 8], 200, 8)).toEqual([-6, -4, -2, 0, 2, 4, 6, 8, 10]);
    expect(ticks([1055, 1753.5], 386, 16)).toEqual([
      0, 200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000,
    ]);
  });

  test("折线图的数据标签和 PowerPoint 一样在点的右边，和点一样高", () => {
    const html = deck([
      {
        chart: {
          type: "line",
          series: [{ value: "v", labels: true }],
          data: {
            table: [
              ["k", "v"],
              ["a", 1],
              ["b", 2],
            ],
          },
        },
        chart_engine: "mso",
        bbox: [0, 0, 280, 220],
      },
    ]).sections[0]!;
    const points = select(html, "path")[0]!
      .attrs.d!.match(/[\d.]+,[\d.]+/g)!
      .map(pair => pair.split(",").map(Number) as [number, number]);
    const labels = select(html, 'text[text-anchor="start"]').filter(text =>
      ["1", "2"].includes(text.text),
    );
    expect(
      labels.map((label, k) => [Number(label.attrs.x) > points[k]![0], Number(label.attrs.y)]),
    ).toEqual(points.map(([, y]) => [true, y]));
  });

  test("饼图和环形图一样大：直径是框的短边减去两边各 11pt，图例在上面时让出图例那一行", () => {
    const radius = (type: string, legend: JsonObject) => {
      const html = deck([
        {
          chart: {
            type,
            legend,
            data: {
              table: [
                ["k", "v"],
                ["一季度", 1],
                ["二季度", 2],
              ],
            },
          },
          chart_engine: "mso",
          bbox: [0, 0, 280, 220],
          st: "10pt",
        },
      ]).sections[0]!;
      return Number(/A([\d.]+),/.exec(select(html, "path")[0]!.attrs.d!)![1]);
    };
    expect(Math.round(radius("pie", { show: false }) * 2)).toBe(199);
    expect(radius("doughnut", { show: false })).toBe(radius("pie", { show: false }));
    expect(Math.round(radius("pie", { position: "top" }) * 2)).toBe(176);
  });

  type Rect = Readonly<{ x: number; y: number; w: number; h: number; fill: string }>;
  const drawn = (chart: JsonObject) => {
    const {
      sections: [html],
      warnings,
    } = deck([{ chart, chart_engine: "mso", bbox: [0, 0, 300, 200], st: "8pt" }]);
    const bars = select(html!, "rect")
      .map(({ attrs }): Rect => ({
        x: Number(attrs.x),
        y: Number(attrs.y),
        w: Number(attrs.width),
        h: Number(attrs.height),
        fill: attrs.fill!,
      }))
      .filter(({ w, h }) => Math.max(w, h) > 10);
    return {
      html: html!,
      warnings,
      bars,
      of: (accent: number) => bars.filter(({ fill }) => fill === `var(--accent${accent})`),
      texts: select(html!, "text"),
    };
  };
  const mixed = {
    table: [
      ["k", "A", "B"],
      ["x", 4, 2],
      ["y", -2, 6],
    ],
  };

  test("堆叠的柱子一段接一段：正数往上摞，负数往下摞，轴按摞起来的总数定", () => {
    const { of, texts } = drawn({ type: "bar", stacked: true, data: mixed }),
      [ax, ay] = of(1) as [Rect, Rect],
      [bx, by] = of(2) as [Rect, Rect];
    expect([bx.x, bx.w]).toEqual([ax.x, ax.w]);
    expect(bx.y + bx.h).toBeCloseTo(ax.y, 1);
    expect(by.y + by.h).toBeCloseTo(ay.y, 1);
    expect(ax.y + ax.h).toBeCloseTo(ay.y, 1);
    expect(ax.h / bx.h).toBeCloseTo(2, 1);
    expect(texts.map(({ text }) => text)).toEqual(expect.arrayContaining(["-3", "7"]));
  });

  test("百分百堆叠：每根一样高，轴写百分数；标签写原来的数，摆在正中，写了 outside 也一样", () => {
    const { bars, texts } = drawn({
      type: "bar",
      stacked: "percent",
      data: {
        table: [
          ["k", "A", "B"],
          ["x", 3, 1],
          ["y", 10, 10],
        ],
      },
      series: [{ value: "A", labels: { position: "outside" } }, "B"],
    });
    const tall = (x: number) => bars.filter(bar => bar.x === x).reduce((sum, { h }) => sum + h, 0),
      [first, second] = [...new Set(bars.map(({ x }) => x))] as [number, number];
    expect(tall(first)).toBeCloseTo(tall(second), 1);
    expect(texts.map(({ text }) => text)).toEqual(
      expect.arrayContaining(["0%", "100%", "3", "10"]),
    );
    const ends = (values: number[][]) => {
      const shown = drawn({
        type: "bar",
        stacked: "percent",
        data: { table: [["k", "A", "B"], ...values.map(row => ["x", ...row])] },
      })
        .texts.map(({ text }) => text)
        .filter(text => text.endsWith("%"))
        .map(text => parseInt(text));
      return [Math.min(...shown), Math.max(...shown)];
    };
    expect([ends([[1, 3]]), ends([[-1, 3]]), ends([[-1, -3]])]).toEqual([
      [0, 100],
      [-40, 100],
      [-100, 0],
    ]);
    const label = texts.find(({ text }) => text === "3")!,
      bar = bars.find(({ fill }) => fill === "var(--accent1)")!;
    expect(Number(label.attrs.y)).toBeCloseTo(bar.y + bar.h / 2, 1);
  });

  test("横条图：第一个类别在最下面，长短按数走，负数往左；类别写在左边，数写在下面", () => {
    const { of, texts } = drawn({ type: "bar", horizontal: true, data: mixed }),
      [ax, ay] = of(1) as [Rect, Rect],
      [bx] = of(2) as [Rect];
    expect(ax.y).toBeGreaterThan(ay.y);
    expect(ax.y).toBeGreaterThan(bx.y);
    expect(ax.w / bx.w).toBeCloseTo(2, 1);
    expect(ay.x + ay.w).toBeCloseTo(ax.x, 1);
    expect(ax.h).toBeCloseTo(bx.h, 1);
    const spot = (name: string) => texts.find(({ text }) => text === name)!.attrs;
    expect(Number(spot("x").x)).toBeLessThan(ax.x);
    expect(Number(spot("0").y)).toBeGreaterThan(ax.y + ax.h);
  });

  test("图例在旁边时的先后和柱子摆的先后一致，在下面时照数据的顺序", () => {
    const order = (chart: JsonObject) =>
      drawn({ type: "bar", data: mixed, ...chart })
        .texts.filter(({ text }) => ["A", "B"].includes(text))
        .map(({ text }) => text)
        .join("");
    expect([
      order({}),
      order({ stacked: true }),
      order({ horizontal: true }),
      order({ horizontal: true, stacked: true }),
    ]).toEqual(["AB", "BA", "BA", "AB"]);
    expect(order({ stacked: true, legend: { position: "bottom" } })).toBe("AB");
  });

  test("网格线画在柱子下面，横条图里是竖的；不写就没有", () => {
    const grey = (chart: JsonObject) =>
      select(drawn({ type: "bar", data: mixed, ...chart }).html, 'line[stroke="#D9D9D9"]').map(
        ({ attrs }) => attrs,
      );
    expect(grey({})).toEqual([]);
    const flat = grey({ axes: { y: { grid: true } } }),
      upright = grey({ horizontal: true, axes: { y: { grid: true } } });
    expect(flat.length).toBeGreaterThan(2);
    expect(flat.every(({ y1, y2 }) => y1 === y2)).toBe(true);
    expect(upright.length).toBeGreaterThan(2);
    expect(upright.every(({ x1, x2 }) => x1 === x2)).toBe(true);
    const { html } = drawn({
      type: "bar",
      data: mixed,
      axes: { y: { grid: "#FF0000", show: false } },
    });
    expect(html.indexOf('stroke="#FF0000"')).toBeGreaterThan(0);
    expect(html.indexOf('stroke="#FF0000"')).toBeLessThan(
      html.lastIndexOf('fill="var(--accent1)"'),
    );
  });

  test("折线上的标记点：每个点一个，图例里也有一个；九种符号都画得出来", () => {
    const table = [
        ["k", "A"],
        ["x", 1],
        ["y", 2],
      ],
      legend = { show: true };
    const [dot] = select(
      drawn({ type: "line", legend, data: { table }, series: [{ value: "A", marker: true }] }).html,
      "circle",
    );
    expect(dot!.attrs).toMatchObject({
      r: "2.5",
      fill: "var(--accent1)",
      stroke: "var(--accent1)",
    });
    const plain = drawn({ type: "line", legend, data: { table } }).html;
    const marks = (html: string) =>
      ["circle", "path", "rect"].reduce((sum, tag) => sum + select(html, tag).length, 0);
    for (const symbol of [
      "circle",
      "square",
      "diamond",
      "triangle",
      "x",
      "plus",
      "star",
      "dash",
      "dot",
    ]) {
      const { html, warnings } = drawn({
        type: "line",
        legend,
        data: { table },
        series: [{ value: "A", marker: { symbol, size: 8, fill: "#FFFFFF" } }],
      });
      expect([symbol, marks(html) - marks(plain), warnings]).toEqual([symbol, 3, []]);
    }
  });

  test("标签写 show: false 就不标数，别的写法留在原处", () => {
    const words = (type: string, labels: JsonObject) =>
      drawn({
        type,
        legend: { show: false },
        axes: { y: { show: false } },
        series: [{ value: "A", labels }],
        data: {
          table: [
            ["k", "A"],
            ["x", 41],
            ["y", 42],
          ],
        },
      })
        .texts.map(({ text }) => text)
        .filter(text => text.startsWith("4"));
    for (const type of ["bar", "line", "area", "pie", "doughnut"])
      expect([type, words(type, { st: "9pt" }), words(type, { st: "9pt", show: false })]).toEqual([
        type,
        ["41", "42"],
        [],
      ]);
  });

  describe("写死的刻度装不下折线和面积里的数", () => {
    const VALUES = [5, 30, -12, 8, 20, 9],
      WIDE = [40, 50, 60];
    const cut = (type: string, y: { min: number; max: number }, values: (number | null)[]) => {
      const { html, texts } = drawn({
        type,
        axes: { y },
        series: [{ value: "A", labels: true, ...(type === "line" ? { marker: true } : {}) }],
        data: { table: [["k", "A"], ...values.map((value, k) => [`q${k}`, value])] },
      });
      const ticks = select(html, 'text[text-anchor="end"]').map(({ attrs }) => Number(attrs.y)),
        [bottom, top] = [Math.max(...ticks), Math.min(...ticks)] as const;
      const spot = (value: number) => bottom - ((value - y.min) / (y.max - y.min)) * (bottom - top),
        at = (k: number) => Number(texts.find(({ text }) => text === `q${k}`)!.attrs.x);
      const pieces = select(html, "path")
        .flatMap(({ attrs }) => attrs.d!.split("M").slice(1))
        .map(piece =>
          [...piece.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(
            m => [Number(m[1]), Number(m[2])] as const,
          ),
        );
      return {
        pieces,
        spot,
        at,
        bottom,
        top,
        written: texts.map(({ text }) => text),
        marks: select(html, "circle").length,
      };
    };
    const near = (pieces: readonly (readonly (readonly [number, number])[])[]) =>
      pieces.map(piece => piece.map(([x, y]) => [Math.round(x), Math.round(y)]));

    test("折线在刻度的边上断开，断的地方和线穿过那条边的地方一样；正好等于最大值的点照画", () => {
      const { pieces, spot, at, bottom, top } = cut("line", { min: 0, max: 20 }, VALUES),
        step = at(1) - at(0);
      const cross = (k: number, edge: number) =>
        at(k) + ((edge - VALUES[k]!) / (VALUES[k + 1]! - VALUES[k]!)) * step;
      expect(near(pieces)).toEqual(
        near([
          [
            [at(0), spot(5)],
            [cross(0, 20), top],
          ],
          [
            [cross(1, 20), top],
            [cross(1, 0), bottom],
          ],
          [
            [cross(2, 0), bottom],
            [at(3), spot(8)],
            [at(4), top],
            [at(5), spot(9)],
          ],
        ]),
      );
    });

    test("面积图削平在刻度的边上，不画到图外面去；整组数都超出的，填满整张图", () => {
      const { pieces, at, bottom, top } = cut("area", { min: 0, max: 20 }, VALUES),
        step = at(1) - at(0),
        ys = pieces.flat().map(([, y]) => y);
      expect([Math.min(...ys), Math.max(...ys)].map(Math.round)).toEqual(
        [top, bottom].map(Math.round),
      );
      const flat = pieces
        .flat()
        .filter(([x, y]) => Math.round(y) === Math.round(top) && x < at(2))
        .map(([x]) => Math.round(x));
      expect([Math.min(...flat), Math.max(...flat)]).toEqual(
        [at(0) + step * (15 / 25), at(1) + step * (10 / 42)].map(Math.round),
      );
      const over = cut("area", { min: 0, max: 20 }, WIDE),
        all = over.pieces.flat().map(([, y]) => y);
      expect([Math.min(...all), Math.max(...all)].map(Math.round)).toEqual(
        [over.top, over.bottom].map(Math.round),
      );
      expect(cut("line", { min: 0, max: 20 }, WIDE).pieces).toEqual([]);
    });

    test("画不出来的点不带标记也不标数，画得出来的照旧", () => {
      const seen = (type: string) => {
        const { written } = cut(type, { min: 0, max: 20 }, [5, 33, -12, 7, 20, 9]);
        return [5, 33, -12, 7, 9].filter(value => written.includes(`${value}`));
      };
      expect([seen("line"), seen("area")]).toEqual([
        [5, 7, 9],
        [5, 7, 9],
      ]);
      expect(cut("line", { min: 0, max: 20 }, VALUES).marks).toBe(4);
    });
  });

  test("用错地方的键打印注意，图照样画", () => {
    expect(drawn({ type: "line", stacked: true, data: mixed }).warnings).toEqual([
      "[slide 1] blocks/0: chart stacked only works on bar and column; ignored for line",
    ]);
    expect(drawn({ type: "bar", stacked: "all", data: mixed }).warnings).toEqual([
      `[slide 1] blocks/0: chart stacked must be true or "percent", not 'all'; ignored`,
    ]);
    expect(
      drawn({ type: "bar", data: mixed, series: [{ value: "A", marker: true }] }).warnings,
    ).toEqual(["[slide 1] blocks/0: series marker only works on line; ignored"]);
    expect(
      drawn({ type: "line", data: mixed, series: [{ value: "A", marker: { symbol: "heart" } }] })
        .warnings[0],
    ).toContain("marker symbol 'heart' is not one of circle, square");
  });

  const three = {
    table: [
      ["k", "A"],
      ["x", 3],
      ["y", 2],
      ["z", 4],
    ],
  };
  const plain = { legend: { show: false }, data: three };

  test("柱子之间的空超出 0 到 500 就取最近的一头，和写那一头画得一样，说一次", () => {
    const at = (bar_gap: number, type = "bar") => drawn({ ...plain, type, bar_gap });
    for (const type of ["bar", "column"])
      for (const [given, used] of [
        [600, 500],
        [-5, 0],
      ] as const) {
        const shown = at(given, type);
        expect([given, shown.bars.length, shown.html]).toEqual([given, 3, at(used, type).html]);
        expect(shown.warnings).toEqual([
          `[slide 1] blocks/0: chart bar_gap must be 0 to 500, not ${given}; ${used} was used`,
        ]);
      }
    expect(at(500).warnings).toEqual([]);
    expect(at(0).warnings).toEqual([]);
    expect(at(600, "line").warnings).toEqual([]);
  });

  test("折线走到单独上色的点的那一段换颜色，别的段不变；第一个点前面没有线，空点后面也没有", () => {
    const strokes = (points: Json, table: Json = three.table) =>
      select(
        drawn({ ...plain, type: "line", series: [{ value: "A", points }], data: { table } }).html,
        "path",
      ).map(({ attrs }) => [attrs.stroke, attrs.d!.match(/[ML]/g)!.join("")]);
    const own = "var(--accent1)";
    expect(strokes([])).toEqual([[own, "MLL"]]);
    expect(strokes([{ index: 1, fill: "#FF0000" }])).toEqual([
      [own, "ML"],
      ["#FF0000", "ML"],
    ]);
    expect(
      strokes([
        { index: 1, fill: "#FF0000" },
        { index: 2, fill: "#00FF00" },
      ]),
    ).toEqual([
      ["#FF0000", "ML"],
      ["#00FF00", "ML"],
    ]);
    expect(strokes([{ index: 0, fill: "#FF0000" }])).toEqual([[own, "MLL"]]);
    expect(
      strokes(
        [{ index: 2, fill: "#FF0000" }],
        [
          ["k", "A"],
          ["x", 3],
          ["y", null],
          ["z", 4],
          ["w", 5],
        ],
      ),
    ).toEqual([[own, "MML"]]);
  });

  test("单独上色的点对不上类别的不管并说一声；同一个点写两遍，后一遍算数；没写颜色的跟着这组数", () => {
    const fills = (points: Json) => {
      const { bars, warnings } = drawn({
        ...plain,
        type: "bar",
        series: [{ value: "A", points }],
      });
      return [bars.map(({ fill }) => fill), warnings];
    };
    const own = "var(--accent1)";
    for (const index of [-1, 3, 1.5])
      expect(fills([{ index, fill: "#FF0000" }])).toEqual([
        [own, own, own],
        [
          `[slide 1] blocks/0: series points index must be a whole number from 0 to 2, not ${index}; ignored`,
        ],
      ]);
    expect(
      fills([
        { index: 1, fill: "#FF0000" },
        { index: 1, fill: "#00FF00" },
      ]),
    ).toEqual([[own, "#00FF00", own], []]);
    expect(fills([{ index: 1 }])).toEqual([[own, own, own], []]);
  });

  test("饼图和环形图写了这组数的颜色，每一块和图例都是它；单独上色的点盖过它", () => {
    for (const type of ["pie", "doughnut"]) {
      const { html } = drawn({
        type,
        data: three,
        series: [{ value: "A", fill: "#00FF00", points: [{ index: 1, fill: "#FF0000" }] }],
      });
      const fills = ["#00FF00", "#FF0000", "#00FF00"];
      for (const tag of ["path", "rect"])
        expect([type, tag, select(html, tag).map(({ attrs }) => attrs.fill)]).toEqual([
          type,
          tag,
          fills,
        ]);
    }
  });

  test("画不了的图表引擎画成占位框并报出来", () => {
    const rendered = deck([{ chart: { mark: "bar" }, bbox: [0, 0, 100, 100] }]);
    expect(select(rendered.sections[0]!, ".ph")[0]!.text).toBe("chart (vega_lite)");
    expect(rendered.warnings).toEqual([
      "[slide 1] blocks/0: chart engine 'vega_lite' is not supported yet; a placeholder was drawn instead",
    ]);
  });
});
