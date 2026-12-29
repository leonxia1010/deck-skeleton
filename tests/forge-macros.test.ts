import type { Element } from "@xmldom/xmldom";
import { describe, expect, test } from "bun:test";
import { box, find, findAll, groupShapes, render, shapes, text } from "./forge.ts";

function fill(shape: Element | undefined): string | null {
  return find(shape, "p:spPr/a:solidFill/a:srgbClr")?.getAttribute("val") ?? null;
}

function expand(macro: Record<string, unknown>) {
  const { slide, warnings } = render([macro]);
  return { found: shapes(slide), warnings };
}

describe("转 PPT 的 $for 展开", () => {
  test("排一行，宽度扣掉间距平分", () => {
    const { found, warnings } = expand({
      $for: "$items, row",
      items: ["Discover", "Design", "Develop", "Deploy"],
      bbox: [58, 120, 844, 80],
      gap: 16,
      block: { rect: "$items", fill: "$fills" },
      fills: ["#051C2C", "#1A3A5C", "#34587C", "#7AA9D6"],
    });
    expect(warnings).toEqual([]);
    expect(found.map(box)).toEqual([
      [58, 120, 199, 80],
      [273, 120, 199, 80],
      [488, 120, 199, 80],
      [703, 120, 199, 80],
    ]);
    expect(found.map(text)).toEqual(["Discover", "Design", "Develop", "Deploy"]);
    expect(found.map(fill)).toEqual(["051C2C", "1A3A5C", "34587C", "7AA9D6"]);
  });

  test("column 往下排", () => {
    const { found } = expand({
      $for: "$rows, column",
      rows: ["A", "B", "C"],
      bbox: [10, 20, 200, 100],
      gap: 5,
      block: { tbox: "$rows" },
    });
    expect(found.map(box)).toEqual([
      [10, 20, 200, 30],
      [10, 55, 200, 30],
      [10, 90, 200, 30],
    ]);
  });

  test("不写排法就是一行", () => {
    const { found } = expand({
      $for: "$items",
      items: ["A", "B"],
      bbox: [0, 0, 100, 10],
      block: { rect: "$items" },
    });
    expect(found.map(box)).toEqual([
      [0, 0, 50, 10],
      [50, 0, 50, 10],
    ]);
  });

  test("短的并列数组轮着用", () => {
    const { found } = expand({
      $for: "$items, row",
      items: ["A", "B", "C"],
      bbox: [0, 0, 300, 10],
      block: { rect: "$items", fill: "$fills" },
      fills: ["#111111", "#222222"],
    });
    expect(found.map(fill)).toEqual(["111111", "222222", "111111"]);
  });

  test("模板给了高就不用 bbox 的高", () => {
    const { found } = expand({
      $for: "$items, row",
      items: ["A", "B"],
      bbox: [0, 0, 100, 60],
      block: { rect: "$items", height: 40 },
    });
    expect(found.map(box)).toEqual([
      [0, 0, 50, 40],
      [50, 0, 50, 40],
    ]);
  });

  test("定宽加间距从头挨着排", () => {
    const { found } = expand({
      $for: "$items, row",
      items: ["A", "B", "C"],
      bbox: [0, 0, 400, 10],
      gap: 10,
      block: { rect: "$items", width: 100 },
    });
    expect(found.map(shape => box(shape)[0])).toEqual([0, 110, 220]);
  });

  test("定宽不给间距就两头撑满", () => {
    const { found } = expand({
      $for: "$items, row",
      items: ["A", "B", "C"],
      bbox: [0, 0, 400, 10],
      block: { rect: "$items", width: 100 },
    });
    expect(found.map(shape => box(shape)[0])).toEqual([0, 150, 300]);
  });

  test("嵌在字里的 $items 换掉，别的 $ 照留", () => {
    const { found } = expand({
      $for: "$items, row",
      items: ["Plan", "Ship"],
      bbox: [0, 0, 100, 10],
      block: { rect: "Step: $items costs $12" },
    });
    expect(found.map(text)).toEqual(["Step: Plan costs $12", "Step: Ship costs $12"]);
  });

  test("整个值换掉时保留结构", () => {
    const { found } = expand({
      $for: "$items, row",
      items: [[{ text: "Bold", st: "bold" }, "Plain"], "Simple"],
      bbox: [0, 0, 100, 10],
      block: { tbox: "$items" },
    });
    expect(found.map(text)).toEqual(["Bold\nPlain", "Simple"]);
    expect(
      findAll(found[0], "p:txBody/a:p/a:r/a:rPr").map(properties => properties.getAttribute("b")),
    ).toEqual(["1", "0"]);
  });

  test("宏上的共同属性传给每一个", () => {
    const { found, warnings } = expand({
      $for: "$items, row",
      items: ["A", "B"],
      bbox: [0, 0, 100, 10],
      st: "Arial, 16pt",
      stroke: "#000000",
      block: { rect: "$items" },
    });
    expect(warnings).toEqual([]);
    expect(found.map(shape => shape.localName)).toEqual(["sp", "sp"]);
    expect(found.map(box)).toEqual([
      [0, 0, 50, 10],
      [50, 0, 50, 10],
    ]);
    expect(found.map(text)).toEqual(["A", "B"]);
    for (const shape of found) {
      const properties = find(shape, "p:txBody/a:p/a:r/a:rPr")!;
      expect([
        properties.getAttribute("sz"),
        find(properties, "a:latin")!.getAttribute("typeface"),
      ]).toEqual(["1600", "Arial"]);
      expect(find(shape, "p:spPr/a:ln/a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("000000");
    }
  });

  test("组当模板：每格一个组，组里的字各自换掉", () => {
    const { found } = expand({
      $for: "$labels, row",
      labels: ["One", "Two"],
      bbox: [0, 0, 500, 120],
      block: {
        group: [{ tbox: "$labels", bbox: [0, 0, 200, 24] }],
        local_coord: true,
        width: 200,
        height: 120,
      },
    });
    expect(found.map(shape => shape.localName)).toEqual(["grpSp", "grpSp"]);
    expect(found.map(box)).toEqual([
      [0, 0, 200, 120],
      [300, 0, 200, 120],
    ]);
    expect(found.map(group => text(groupShapes(group)[0]!))).toEqual(["One", "Two"]);
  });

  test("组里的宏也展开", () => {
    const { found } = expand({
      group: [
        {
          $for: "$items, row",
          items: ["A", "B"],
          bbox: [0, 0, 100, 10],
          block: { rect: "$items" },
        },
      ],
      fill: "#FFFFFF",
    });
    expect(found.map(text)).toEqual(["A", "B"]);
    expect(found.map(fill)).toEqual(["FFFFFF", "FFFFFF"]);
  });

  test("普通块原样过去", () => {
    const { found, warnings } = expand({ tbox: "$not_a_macro", bbox: [0, 0, 10, 10] });
    expect(warnings).toEqual([]);
    expect(found.map(text)).toEqual(["$not_a_macro"]);
    expect(box(found[0]!)).toEqual([0, 0, 10, 10]);
  });

  test.each([
    [
      { $grid: "$rows", rows: [["A"]], bbox: [0, 0, 10, 10], block: { rect: "$rows" } },
      "$grid is not supported yet",
    ],
    [{ $pyramid: ["A", "B"], bbox: [0, 0, 10, 10] }, "$pyramid is not supported yet"],
    [{ $connector: "#a.right -> #b.left" }, "$connector is not supported yet"],
    [
      { $for: "$items, concentric", items: ["A"], bbox: [0, 0, 10, 10], block: { rect: "" } },
      "layout 'concentric'",
    ],
    [{ $for: "#nodes", block: { rect: "" } }, "only `$array` sources"],
    [
      { $for: "$items, row", items: [], bbox: [0, 0, 10, 10], block: { rect: "" } },
      "non-empty array",
    ],
    [{ $for: "$items, row", items: ["A"], block: { rect: "" } }, "needs a bbox"],
    [{ $for: "$items, row", items: ["A"], bbox: [0, 0, 10, 10] }, "needs a `block` template"],
  ])("不支持或写坏的宏警告一次、整个丢掉：%j", (macro, expected) => {
    const { found, warnings } = expand(macro);
    expect(found).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toStartWith("[slide 1] blocks/0: ");
    expect(warnings[0]).toContain(expected);
  });

  test("宏上的渐变不拆开，每个都拿整段渐变并警告", () => {
    const { found, warnings } = expand({
      $for: "$items, row",
      items: ["A", "B"],
      bbox: [0, 0, 100, 10],
      fill: "#051C2C, #7AA9D6",
      block: { rect: "$items" },
    });
    expect(
      found.map(shape =>
        findAll(shape, "p:spPr/a:gradFill/a:gsLst/a:gs").map(stop =>
          find(stop, "a:srgbClr")!.getAttribute("val"),
        ),
      ),
    ).toEqual([
      ["051C2C", "7AA9D6"],
      ["051C2C", "7AA9D6"],
    ]);
    expect(warnings).toEqual([
      "[slide 1] blocks/0: splitting a $for gradient fill across items is not supported yet; each item gets the whole gradient",
    ]);
  });

  test("展开出来的块记着自己在原稿里的位置", () => {
    const off = [2000, 0, 10, 10];
    const { warnings } = render([
      { tbox: "a", bbox: off },
      {
        $for: "$items, row",
        items: ["A", "B"],
        bbox: [2000, 0, 100, 10],
        block: { tbox: "$items" },
      },
      { $pyramid: ["x"], bbox: [0, 0, 10, 10] },
      { group: [{ tbox: "t", bbox: off }] },
      {
        $for: "$items, row",
        items: ["A"],
        bbox: [0, 0, 100, 10],
        st: "bold",
        block: { group: [{ tbox: "$items", bbox: off }], local_coord: true },
      },
    ]);
    expect(warnings.map(warning => warning.match(/blocks\/[^\s:）]*/)?.[0])).toEqual([
      "blocks/2",
      "blocks/0",
      "blocks/1/block[0]",
      "blocks/1/block[1]",
      "blocks/3/group/0",
      "blocks/4/block[0]/group/0",
    ]);
  });
});
