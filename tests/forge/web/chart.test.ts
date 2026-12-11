import { describe, expect, test } from "bun:test";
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

  test("画不了的图表引擎画成占位框并报出来", () => {
    const rendered = deck([{ chart: { mark: "bar" }, bbox: [0, 0, 100, 100] }]);
    expect(select(rendered.sections[0]!, ".ph")[0]!.text).toBe("chart (vega_lite)");
    expect(rendered.warnings).toEqual(["[slide 1] blocks/0: chart engine 'vega_lite' is not supported yet; a placeholder was drawn instead"]);
  });
});
