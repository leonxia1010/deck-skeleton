import { describe, expect, test } from "bun:test";
import type { JsonObject } from "../../../src/pptx/schema.ts";
import { deck, select } from "./web.ts";

describe("forge 画成网页：图表", () => {
  const data = { table: [["Month", "A", "B"], ["Jan", 1, 2], ["Feb", 3, 4], ["Mar", 5, 6]] };

  test("柱状图每个数一根柱子，图例列出系列", () => {
    const html = deck([{ chart: { type: "column", data }, chart_engine: "mso", bbox: [0, 0, 300, 200] }]).sections[0]!;
    const bars = select(html, "rect").filter(rect => Number(rect.attrs.width) > 10);
    expect(bars.map(bar => bar.attrs.fill)).toEqual(["var(--accent1)", "var(--accent1)", "var(--accent1)", "var(--accent2)", "var(--accent2)", "var(--accent2)"]);
    expect(select(html, "text").map(text => text.text)).toEqual(expect.arrayContaining(["A", "B", "Jan", "Feb", "Mar"]));
  });

  test("饼图每个数一块，数据标签按格式写", () => {
    const html = deck([{ chart: { type: "pie", series: [{ value: "A", labels: { format: "0%" } }], data: { table: [["k", "A"], ["x", 0.25], ["y", 0.75]] } }, chart_engine: "mso", bbox: [0, 0, 300, 200] }]).sections[0]!;
    expect(select(html, "path").length).toBe(2);
    expect(select(html, "text").map(text => text.text)).toEqual(["x", "y", "25%", "75%"]);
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

  test("纵轴的范围和间隔和 PowerPoint 自动定的一样：图越矮、字越大，格越少；数挤在一起时不从 0 起", () => {
    const ticks = (values: number[], height: number, font: number) => {
      const html = deck([{ chart: { type: "bar", data: { table: [["k", "v"], ...values.map((v, i) => [`q${i}`, v])] } }, chart_engine: "mso", bbox: [0, 0, 220, height], st: `${font}pt` }]).sections[0]!;
      return select(html, 'text[text-anchor="end"]').map(text => Number(text.text));
    };
    expect(ticks([2, 4, 9], 200, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(ticks([2, 4, 9], 100, 8)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(ticks([2, 4, 9], 100, 14)).toEqual([0, 5, 10]);
    expect(ticks([55, 60, 62], 100, 8)).toEqual([50, 52, 54, 56, 58, 60, 62, 64]);
    expect(ticks([95, 97, 99], 100, 8)).toEqual([92, 94, 96, 98, 100]);
    expect(ticks([-5, 3, 8], 200, 8)).toEqual([-6, -4, -2, 0, 2, 4, 6, 8, 10]);
    expect(ticks([1055, 1753.5], 386, 16)).toEqual([0, 200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000]);
  });

  test("折线图的数据标签和 PowerPoint 一样在点的右边，和点一样高", () => {
    const html = deck([{ chart: { type: "line", series: [{ value: "v", labels: true }], data: { table: [["k", "v"], ["a", 1], ["b", 2]] } }, chart_engine: "mso", bbox: [0, 0, 280, 220] }]).sections[0]!;
    const points = select(html, "path")[0]!.attrs.d!.match(/[\d.]+,[\d.]+/g)!.map(pair => pair.split(",").map(Number) as [number, number]);
    const labels = select(html, 'text[text-anchor="start"]').filter(text => ["1", "2"].includes(text.text));
    expect(labels.map((label, k) => [Number(label.attrs.x) > points[k]![0], Number(label.attrs.y)])).toEqual(points.map(([, y]) => [true, y]));
  });

  test("饼图和环形图一样大：直径是框的短边减去两边各 11pt，图例在上面时让出图例那一行", () => {
    const radius = (type: string, legend: JsonObject) => {
      const html = deck([{ chart: { type, legend, data: { table: [["k", "v"], ["一季度", 1], ["二季度", 2]] } }, chart_engine: "mso", bbox: [0, 0, 280, 220], st: "10pt" }]).sections[0]!;
      return Number(/A([\d.]+),/.exec(select(html, "path")[0]!.attrs.d!)![1]);
    };
    expect(Math.round(radius("pie", { show: false }) * 2)).toBe(199);
    expect(radius("doughnut", { show: false })).toBe(radius("pie", { show: false }));
    expect(Math.round(radius("pie", { position: "top" }) * 2)).toBe(176);
  });

  test("画不了的图表引擎画成占位框并报出来", () => {
    const rendered = deck([{ chart: { mark: "bar" }, bbox: [0, 0, 100, 100] }]);
    expect(select(rendered.sections[0]!, ".ph")[0]!.text).toBe("chart (vega_lite)");
    expect(rendered.warnings).toEqual(["[slide 1] blocks/0: chart engine 'vega_lite' is not supported yet; a placeholder was drawn instead"]);
  });
});
