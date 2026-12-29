import type { Element } from "@xmldom/xmldom";
import { describe, expect, test } from "bun:test";
import { attrs, find, findAll, render, shapes } from "./forge.ts";

const BOX = [0, 0, 100, 20];

function look(properties: Element) {
  const font = (tag: string) => find(properties, tag)?.getAttribute("typeface") ?? null;
  return {
    size: properties.getAttribute("sz") || null,
    color: find(properties, "a:solidFill/a:srgbClr")?.getAttribute("val") ?? null,
    bold: properties.getAttribute("b"),
    italic: properties.getAttribute("i"),
    underline: properties.getAttribute("u"),
    strike: properties.getAttribute("strike"),
    latin: font("a:latin"),
    ea: font("a:ea"),
    cs: font("a:cs"),
  };
}

const PLAIN = {
  size: null,
  color: null,
  bold: "0",
  italic: "0",
  underline: "none",
  strike: "noStrike",
  latin: null,
  ea: null,
  cs: null,
};

function styled(...sts: string[]) {
  return shapes(render(sts.map(st => ({ tbox: "x", bbox: BOX, st }))).slide).map(shape =>
    look(find(shape, "p:txBody/a:p/a:r/a:rPr")!),
  );
}

function inherited(parent: string, own: string) {
  return look(
    find(
      shapes(
        render([{ tbox: { runs: [{ text: "x", st: own }] }, bbox: BOX, st: parent }]).slide,
      )[0],
      "p:txBody/a:p/a:r/a:rPr",
    )!,
  );
}

function fills(...paints: string[]) {
  return render(paints.map(fill => ({ rect: "", bbox: BOX, fill })));
}

describe("转 PPT 的样式写法", () => {
  test("一整串样式", () => {
    expect(styled("Arial, ea:SimSun, 16pt, #FFFFFF, bold")).toEqual([
      { ...PLAIN, size: "1600", color: "FFFFFF", bold: "1", latin: "Arial", ea: "SimSun" },
    ]);
  });

  test("先后顺序不要紧", () => {
    const [one, other] = styled("bold, #333333, 22pt, Georgia", "Georgia, 22pt, bold, #333333");
    expect(one).toEqual(other!);
    expect(one).toEqual({ ...PLAIN, size: "2200", color: "333333", bold: "1", latin: "Georgia" });
  });

  test("拉丁和东亚一起设，ea:none", () => {
    expect(styled("lt+ea:Inter", "ea:none")).toEqual([
      { ...PLAIN, latin: "Inter", ea: "Inter" },
      PLAIN,
    ]);
  });

  test("复杂文种字体单独设、和别的一起设", () => {
    expect(
      styled(
        "cs:微软雅黑",
        "lt+ea+cs:微软雅黑",
        "ea+cs:微软雅黑",
        "Arial, ea:SimSun, cs:Tahoma",
        "cs:none",
        "ea+cs:none",
      ),
    ).toEqual([
      { ...PLAIN, cs: "微软雅黑" },
      { ...PLAIN, latin: "微软雅黑", ea: "微软雅黑", cs: "微软雅黑" },
      { ...PLAIN, ea: "微软雅黑", cs: "微软雅黑" },
      { ...PLAIN, latin: "Arial", ea: "SimSun", cs: "Tahoma" },
      PLAIN,
      PLAIN,
    ]);
  });

  test("原有的字体写法意思不变", () => {
    expect(styled("lt:Arial", "lt+ea:none", "Arial, ea:none")).toEqual([
      { ...PLAIN, latin: "Arial" },
      { ...PLAIN, latin: "none", ea: "none" },
      { ...PLAIN, latin: "Arial" },
    ]);
  });

  test("往下传的复杂文种字体能接着用，也能用 cs:none 取消", () => {
    expect(inherited("lt+ea+cs:微软雅黑", "Arial")).toEqual({
      ...PLAIN,
      latin: "Arial",
      ea: "微软雅黑",
      cs: "微软雅黑",
    });
    expect(inherited("lt+ea+cs:微软雅黑", "cs:none").cs).toBeNull();
  });

  test("开关和前面加减号的取消", () => {
    expect(styled("italic, underline, strike, -bold")).toEqual([
      { ...PLAIN, italic: "1", underline: "sng", strike: "sngStrike" },
    ]);
  });

  test("以 pt 结尾的字体名不当字号", () => {
    expect(styled("Segoe Script, 13.5pt")).toEqual([
      { ...PLAIN, size: "1350", latin: "Segoe Script" },
    ]);
  });

  test("空样式和不写一样", () => {
    const [empty, none] = shapes(
      render([
        { tbox: "x", bbox: BOX, st: "" },
        { tbox: "x", bbox: BOX },
      ]).slide,
    ).map(shape => look(find(shape, "p:txBody/a:p/a:r/a:rPr")!));
    expect(empty).toEqual(PLAIN);
    expect(none).toEqual(PLAIN);
  });

  test("样式里颜色写错，这个块跳过并警告", () => {
    const { slide, warnings } = render([{ tbox: "x", bbox: BOX, st: "Arial, #12" }]);
    expect(shapes(slide)).toEqual([]);
    expect(warnings).toEqual([
      "[slide 1] blocks/0: tbox could not be rendered (ColorError: invalid colour '#12'); skipped",
    ]);
  });

  test("子级给了的盖过上级，没给的接着用上级的", () => {
    expect(inherited("Arial, ea:SimSun, 14pt, #333333, bold", "20pt, -bold, ea:none")).toEqual({
      ...PLAIN,
      size: "2000",
      color: "333333",
      latin: "Arial",
    });
  });
});

describe("转 PPT 的颜色", () => {
  test("RGB 和透明度写在前面的颜色", () => {
    const [plain, translucent] = shapes(fills("#7aa9d6", "#80FF0000").slide).map(shape =>
      find(shape, "p:spPr/a:solidFill/a:srgbClr")!,
    );
    expect(plain!.getAttribute("val")).toBe("7AA9D6");
    expect(findAll(plain, "a:alpha")).toEqual([]);
    expect(translucent!.getAttribute("val")).toBe("FF0000");
    expect(find(translucent, "a:alpha")!.getAttribute("val")).toBe("50196");
  });

  test("none 不填，写错的颜色整块跳过", () => {
    const { slide, warnings } = fills("none", "#FFF", "red", "#GGGGGG", "");
    const [none, ...rest] = shapes(slide);
    expect(find(none, "p:spPr/a:noFill")).toBeDefined();
    expect(rest).toEqual([]);
    expect(warnings).toEqual([
      "[slide 1] blocks/1: rect could not be rendered (ColorError: invalid colour '#FFF'); skipped",
      "[slide 1] blocks/2: rect could not be rendered (ColorError: invalid colour 'red'); skipped",
      "[slide 1] blocks/3: rect could not be rendered (ColorError: invalid colour '#GGGGGG'); skipped",
      "[slide 1] blocks/4: rect could not be rendered (ColorError: a gradient needs at least two stops: ''); skipped",
    ]);
  });

  test("渐变的几种写法、纯色和不填", () => {
    const { slide, warnings } = fills(
      "#FFFFFF, #4472C4 @90",
      "#FFFFFF, #000000 @c50,50",
      "#FFFFFF, #000000 @r20,80",
      "#FFFFFF, #000000 @s50,50",
      "#051C2C",
      "none",
    );
    expect(warnings).toEqual([]);
    const [linear, circle, rect, shape, solid, none] = shapes(slide).map(item =>
      find(item, "p:spPr")!,
    );
    expect(
      findAll(linear, "a:gradFill/a:gsLst/a:gs").map(stop => [
        stop.getAttribute("pos"),
        find(stop, "a:srgbClr")!.getAttribute("val"),
      ]),
    ).toEqual([
      ["0", "FFFFFF"],
      ["100000", "4472C4"],
    ]);
    expect(find(linear, "a:gradFill/a:lin")!.getAttribute("ang")).toBe("5400000");
    expect(find(circle, "a:gradFill/a:path")!.getAttribute("path")).toBe("circle");
    expect(attrs(find(circle, "a:gradFill/a:path/a:fillToRect"))).toEqual({
      l: "50000",
      t: "50000",
      r: "50000",
      b: "50000",
    });
    expect(find(rect, "a:gradFill/a:path")!.getAttribute("path")).toBe("rect");
    expect(find(shape, "a:gradFill/a:path")!.getAttribute("path")).toBe("shape");
    expect(find(solid, "a:solidFill/a:srgbClr")!.getAttribute("val")).toBe("051C2C");
    expect(find(none, "a:noFill")).toBeDefined();
  });
});
