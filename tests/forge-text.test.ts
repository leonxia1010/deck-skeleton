import type { Element } from "@xmldom/xmldom";
import { describe, expect, test } from "bun:test";
import {
  attrs,
  children,
  find,
  findAll,
  names,
  render,
  renderSource,
  rId,
  shapes,
} from "./forge.ts";

const BOX = [0, 0, 400, 100];

function body(
  content: unknown,
  block: Record<string, unknown> = {},
  header: Record<string, unknown> = {},
): Element {
  return find(
    shapes(render([{ tbox: content, bbox: BOX, ...block }], header).slide)[0],
    "p:txBody",
  )!;
}

function texts(txBody: Element): string[][] {
  return findAll(txBody, "a:p").map(paragraph =>
    findAll(paragraph, "a:r/a:t").map(node => node.textContent ?? ""),
  );
}

describe("转 PPT 的文字", () => {
  test("换行分段", () => {
    expect(texts(body("Hello\nWorld"))).toEqual([["Hello"], ["World"]]);
  });

  test("软换行留在同一段", () => {
    const paragraphs = findAll(body("Hello\vWorld"), "a:p");
    expect(paragraphs).toHaveLength(1);
    expect(names(paragraphs[0])).toEqual(["pPr", "r", "br", "r", "endParaRPr"]);
  });

  test("数组每项一段", () => {
    expect(texts(body(["Para 1", "Para 2", { text: "Para 3" }]))).toEqual([
      ["Para 1"],
      ["Para 2"],
      ["Para 3"],
    ]);
  });

  test("空字是一个空段", () => {
    const txBody = body("");
    expect(findAll(txBody, "a:p")).toHaveLength(1);
    expect(texts(txBody)).toEqual([[]]);
  });

  test("数字不带多余的 .0", () => {
    const source = `{"width": 960, "height": 540, "panels": [{"blocks": [{"tbox": 12.5, "bbox": [0, 0, 9, 9]}, {"tbox": 4.0, "bbox": [0, 0, 9, 9]}, {"tbox": 7, "bbox": [0, 0, 9, 9]}]}]}`;
    const found = shapes(renderSource(source).slides[0]!).map(shape =>
      texts(find(shape, "p:txBody")!),
    );
    expect(found).toEqual([[["12.5"]], [["4"]], [["7"]]]);
  });

  test("一段里的字继承又覆盖样式", () => {
    const content = {
      runs: [{ text: "68%" }, { text: " growth", st: "#666666, -bold" }],
      alignment: "center",
    };
    const paragraph = find(body(content, { st: "Arial, ea:SimSun, 20pt, #051C2C, bold" }), "a:p")!;
    expect(find(paragraph, "a:pPr")!.getAttribute("algn")).toBe("ctr");
    const [first, second] = findAll(paragraph, "a:r/a:rPr");
    expect([first!.getAttribute("sz"), first!.getAttribute("b")]).toEqual(["2000", "1"]);
    expect(find(first, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("051C2C");
    expect(find(first, "a:latin")!.getAttribute("typeface")).toBe("Arial");
    expect(find(first, "a:ea")!.getAttribute("typeface")).toBe("SimSun");
    expect(second!.getAttribute("b")).toBe("0");
    expect(find(second, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("666666");
  });

  test("一段字的 color 和渐变字", () => {
    const [plain, shiny] = findAll(
      body({
        runs: [
          { text: "plain", color: "#666666" },
          { text: "shiny", color: "#FF0000, #0000FF @0" },
        ],
      }),
      "a:p/a:r/a:rPr",
    );
    expect(find(plain, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("666666");
    expect(findAll(shiny, "a:gradFill/a:gsLst/a:gs")).toHaveLength(2);
  });

  test("字的属性都写明", () => {
    const properties = find(body("x"), "a:p/a:r/a:rPr")!;
    const picked = Object.fromEntries(
      ["b", "i", "u", "strike", "spc"].map(key => [key, properties.getAttribute(key)]),
    );
    expect(picked).toEqual({ b: "0", i: "0", u: "none", strike: "noStrike", spc: "0" });
    expect(properties.hasAttribute("sz")).toBe(false);
  });

  test("下划线、删除线、ea:none", () => {
    const properties = find(
      body("x", { st: "Arial, ea:none, underline, strike" }),
      "a:p/a:r/a:rPr",
    )!;
    expect([properties.getAttribute("u"), properties.getAttribute("strike")]).toEqual([
      "sng",
      "sngStrike",
    ]);
    expect(find(properties, "a:ea")).toBeUndefined();
  });

  test("复杂文种字体跟拉丁和东亚字体", () => {
    const properties = find(body("x", { st: "lt+ea+cs:微软雅黑" }), "a:p/a:r/a:rPr")!;
    expect(
      children(properties).map(node => [node.localName, node.getAttribute("typeface")]),
    ).toEqual([
      ["latin", "微软雅黑"],
      ["ea", "微软雅黑"],
      ["cs", "微软雅黑"],
    ]);
    expect(find(body("x", { st: "Arial, ea:SimSun" }), "a:p/a:r/a:rPr/a:cs")).toBeUndefined();
    const group = render([
      { group: [{ tbox: "x", bbox: BOX, st: "cs:none" }], st: "cs:Tahoma" },
    ]).slide;
    expect(find(shapes(group)[0], "p:txBody/a:p/a:r/a:rPr/a:cs")).toBeUndefined();
  });

  test("语言跟着每段字里有没有汉字", () => {
    const txBody = body({
      runs: [{ text: "我们是 " }, { text: "Acme" }, { text: "标题\vEnglish" }],
    });
    expect(findAll(txBody, "a:p/a:r/a:rPr").map(node => node.getAttribute("lang"))).toEqual([
      "zh-CN",
      "en-US",
      "zh-CN",
      "zh-CN",
    ]);
    expect(find(body("Acme × Beta｜2026.11"), "a:p/a:r/a:rPr")!.getAttribute("lang")).toBe("en-US");
  });

  test("段距的默认值和给的值", () => {
    const plain = find(body("x"), "a:p/a:pPr")!;
    expect(plain.getAttribute("algn")).toBe("l");
    expect(find(plain, "a:lnSpc")).toBeUndefined();
    expect(find(plain, "a:spcBef/a:spcPts")!.getAttribute("val")).toBe("0");
    expect(find(plain, "a:spcAft/a:spcPts")!.getAttribute("val")).toBe("0");

    const spaced = find(
      body({ text: "x", line_spacing: 1.5, space_before: 6, space_after: 3 }),
      "a:p/a:pPr",
    )!;
    expect(find(spaced, "a:lnSpc/a:spcPct")!.getAttribute("val")).toBe("150000");
    expect(find(spaced, "a:spcBef/a:spcPts")!.getAttribute("val")).toBe("600");
    expect(find(spaced, "a:spcAft/a:spcPts")!.getAttribute("val")).toBe("300");

    const fixed = find(body({ text: "x", line_spacing: "17.5pt" }), "a:p/a:pPr")!;
    expect(find(fixed, "a:lnSpc/a:spcPts")!.getAttribute("val")).toBe("1750");
  });

  test("页码字段显示页码", () => {
    const field = find(
      body({ runs: [{ text: "Page " }, { text: "1", field: "page" }] }, {}, { page_start: 7 }),
      "a:p/a:fld",
    )!;
    expect(field.getAttribute("type")).toBe("slidenum");
    expect(field.getAttribute("id")).toMatch(/^\{.+\}$/);
    expect(find(field, "a:t")!.textContent).toBe("7");
  });

  test.each([
    ["ul,•", { lvl: null, font: null, char: "•", number: null }],
    ["ul", { lvl: null, font: null, char: "•", number: null }],
    ["ul1,l@Wingdings", { lvl: "1", font: "Wingdings", char: "l", number: null }],
    ["ol,1@{}.", { lvl: null, font: null, char: null, number: "arabicPeriod" }],
    ["ol2,i@{}.", { lvl: "2", font: null, char: null, number: "romanLcPeriod" }],
    ["ol,a@({})", { lvl: null, font: null, char: null, number: "alphaLcParenBoth" }],
    ["ol,A@{})", { lvl: null, font: null, char: null, number: "alphaUcParenR" }],
    ["ol,1@{}", { lvl: null, font: null, char: null, number: "arabicPlain" }],
  ])("列表写法 %s", (spec, expected) => {
    const properties = find(body({ text: "Item", list: spec }), "a:p/a:pPr")!;
    expect({
      lvl: properties.getAttribute("lvl"),
      font: find(properties, "a:buFont")?.getAttribute("typeface") ?? null,
      char: find(properties, "a:buChar")?.getAttribute("char") ?? null,
      number: find(properties, "a:buAutoNum")?.getAttribute("type") ?? null,
    }).toEqual(expected);
  });

  test("列表的对象写法、不写列表、写错列表", () => {
    const list = {
      type: "bullet",
      marker: { text: "•", st: "Noto Sans SC, 12.5pt, #B087FD" },
      list_indent: 11,
    };
    const properties = find(body({ text: "Item", list }), "a:p/a:pPr")!;
    expect([properties.getAttribute("marL"), properties.getAttribute("indent")]).toEqual([
      "139700",
      "-139700",
    ]);
    expect(find(properties, "a:buClr/a:srgbClr")!.getAttribute("val")).toBe("B087FD");
    expect(find(properties, "a:buSzPts")!.getAttribute("val")).toBe("1250");
    expect(find(properties, "a:buFont")!.getAttribute("typeface")).toBe("Noto Sans SC");
    expect(find(properties, "a:buChar")!.getAttribute("char")).toBe("•");
    expect(
      names(find(body({ text: "Item", list: null }), "a:p/a:pPr")).filter(name =>
        name.startsWith("bu"),
      ),
    ).toEqual([]);
    const broken = render([{ tbox: { text: "Item", list: "bullets" }, bbox: BOX }]);
    expect(shapes(broken.slide)).toHaveLength(0);
    expect(broken.warnings).toEqual([
      "[slide 1] blocks/0: tbox could not be rendered (ValueError: invalid list spec 'bullets'); skipped",
    ]);
  });

  test("列表段落的属性", () => {
    const properties = find(
      body({ text: "Item", list: "ul1,l@Wingdings", list_indent: 18 }),
      "a:p/a:pPr",
    )!;
    expect([
      properties.getAttribute("marL"),
      properties.getAttribute("indent"),
      properties.getAttribute("lvl"),
    ]).toEqual(["457200", "-228600", "1"]);
    expect(find(properties, "a:buFont")!.getAttribute("typeface")).toBe("Wingdings");
    expect(find(properties, "a:buChar")!.getAttribute("char")).toBe("l");
    const numbered = find(body({ text: "Item", list: "ol,1@{}." }), "a:p/a:pPr")!;
    expect(find(numbered, "a:buAutoNum")!.getAttribute("type")).toBe("arabicPeriod");
  });

  test("段落属性照规范的顺序", () => {
    const content = {
      text: "Item",
      line_spacing: 1.2,
      list: { type: "bullet", marker: { text: "•", st: "Arial, 10pt, #FF0000" } },
    };
    expect(names(find(body(content), "a:p/a:pPr"))).toEqual([
      "lnSpc",
      "spcBef",
      "spcAft",
      "buClr",
      "buSzPts",
      "buFont",
      "buChar",
    ]);
  });

  test("text 里换行的各段共用属性", () => {
    expect(
      findAll(body({ text: "A\nB", alignment: "right" }), "a:p/a:pPr").map(node =>
        node.getAttribute("algn"),
      ),
    ).toEqual(["r", "r"]);
  });

  test("控制字去掉", () => {
    expect(texts(body("a\x01b"))).toEqual([["ab"]]);
  });

  test("文字框的设置都写明，旧的清掉", () => {
    const txBody = body("x", {
      margin: [5, 6, 2, 3],
      v_alignment: "bottom",
      word_wrap: false,
      autofit: "text",
      columns: 2,
      column_gap: 12,
    });
    const properties = find(txBody, "a:bodyPr")!;
    expect(attrs(properties)).toEqual({
      lIns: "63500",
      rIns: "76200",
      tIns: "25400",
      bIns: "38100",
      wrap: "none",
      anchor: "b",
      numCol: "2",
      spcCol: "152400",
    });
    expect(names(properties)).toEqual(["normAutofit"]);
  });

  test("文字框的默认设置", () => {
    const properties = find(body("x"), "a:bodyPr")!;
    expect([properties.getAttribute("wrap"), properties.getAttribute("anchor")]).toEqual([
      "square",
      "t",
    ]);
    expect(names(properties)).toEqual([]);
  });

  test("段尾标记跟最后一段字的样式", () => {
    const content = {
      runs: [
        { text: "small", st: "Arial, 11pt, #C9C9D2" },
        { text: " bold", st: "Arial, 11pt, bold, #FFFFFF" },
      ],
    };
    const end = find(body(content), "a:p/a:endParaRPr")!;
    expect([end.getAttribute("sz"), end.getAttribute("b")]).toEqual(["1100", "1"]);
    expect(find(end, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("FFFFFF");
    expect(find(end, "a:latin")!.getAttribute("typeface")).toBe("Arial");
  });

  test("空行留样式，完全没字就只留空段", () => {
    const blankLine = findAll(body("A\n\nB", { st: "Arial, 20pt" }), "a:p")[1]!;
    expect(find(blankLine, "a:endParaRPr")!.getAttribute("sz")).toBe("2000");
    const empty = find(body("", { st: "Arial, 20pt" }), "a:p")!;
    expect(names(empty)).toEqual(["endParaRPr"]);
    expect(attrs(find(empty, "a:endParaRPr"))).toEqual({});
  });

  test("块级段距才写首末段标记", () => {
    expect(find(body("x"), "a:bodyPr")!.hasAttribute("spcFirstLastPara")).toBe(false);
    expect(
      find(body({ text: "x", space_after: 6 }), "a:bodyPr")!.hasAttribute("spcFirstLastPara"),
    ).toBe(false);
    const spaced = body(["a", "b"], { space_after: 10 });
    expect(find(spaced, "a:bodyPr")!.getAttribute("spcFirstLastPara")).toBe("1");
    expect(
      findAll(spaced, "a:p/a:pPr/a:spcAft/a:spcPts").map(node => node.getAttribute("val")),
    ).toEqual(["1000", "1000"]);
  });

  test("链接登记到页上，字保留自己的颜色", () => {
    const content = {
      runs: [
        { text: "see " },
        { text: "the source", href: "https://example.com/a", char_spacing: 0.5 },
      ],
    };
    const rendered = render([{ tbox: content, bbox: BOX }]);
    const txBody = find(shapes(rendered.slide)[0], "p:txBody")!;
    const [plain, linked] = findAll(txBody, "a:p/a:r/a:rPr");
    expect(find(plain, "a:hlinkClick")).toBeUndefined();
    const click = find(linked, "a:hlinkClick")!;
    const links = Object.values(rendered.rels(1)).filter(rel => rel.external);
    expect(rendered.rels(1)[rId(click)!]).toEqual({
      target: "https://example.com/a",
      external: true,
    });
    expect(links).toHaveLength(1);
    expect(children(find(click, "a:extLst/a:ext"))[0]!.getAttribute("val")).toBe("tx");
    expect(linked!.getAttribute("spc")).toBe("50");
    expect(find(txBody, "a:p/a:endParaRPr")!.getAttribute("spc")).toBe("0");
  });
});
