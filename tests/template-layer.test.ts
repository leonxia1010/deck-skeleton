import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Layer, readLayer } from "../src/pptx/layer.ts";
import { findLayout, sharedTemplate } from "../src/pptx/template.ts";
import { readTheme } from "../src/pptx/theme.ts";
import { tempDir } from "./harness.ts";
import { BRAND, EXTRAS, makeTemplate, PNG_BASE64 } from "./template.ts";

function rounded(value: unknown): unknown {
  if (typeof value === "number") return Math.round(value * 1000) / 1000;
  if (Array.isArray(value)) return value.map(rounded);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rounded(item)]));
  return value;
}

function layers(...names: string[]): Layer[] {
  const path = join(tempDir("layer-"), "base.pptx");
  writeFileSync(path, makeTemplate());
  const presentation = sharedTemplate(path);
  const theme = readTheme(presentation.pkg, presentation.part);
  return names.map(name => readLayer(presentation, findLayout(presentation, name)!, theme));
}

const MASTER_BAND = { rect: "", bbox: [0, 395, 720, 10], fill: "#CC0000", _template: true };
const ROUND_LINE = { stroke: "#0F48D7", line_width: 6, line_ends: ["none", "none", "round"], _template: true };

describe("把底版的版式读成 forge 块", () => {
  test("母版的形状在前，版式的色块、图片、线、缩放过的组跟在后面，坐标换成 pt；占位符不读", () => {
    const [brand] = layers(BRAND);
    const blocks = rounded(brand!.blocks) as Record<string, unknown>[];
    const key = [...brand!.images.keys()][0]!;
    expect(blocks.slice(0, 5)).toEqual([
      MASTER_BAND,
      { rect: "", bbox: [0, 0, 100, 50], fill: "#132555", _template: true },
      { image: key, bbox: [500, 20, 200, 100], _template: true },
      { line: "0,0->300,0", bbox: [40, 380, 300, 0], ...ROUND_LINE },
      { group: [{ line: "0,0->60,0", bbox: [600, 50, 60, 0], ...ROUND_LINE }], _template: true },
    ]);
    expect(blocks.length).toBe(6);
    expect(JSON.stringify(blocks)).not.toContain("Click to edit");
    expect(brand!.background).toEqual({ paint: "#F7F7F7" });
    expect(brand!.warnings).toEqual([]);
  });

  test("不是占位符的字读成段和片段：字号、粗细、颜色写进 st，页码字段换成 field: page", () => {
    const [brand] = layers(BRAND);
    const tag = brand!.blocks.at(-1)!;
    expect(tag).toMatchObject({ bbox: [40, 20, 200, 30], v_alignment: "top", margin: [7.2, 7.2, 3.6, 3.6] });
    const [paragraph] = tag.rect as { runs: { text?: string; field?: string; st: string }[] }[];
    expect(paragraph!.runs.map(run => run.text ?? `{${run.field}}`)).toEqual(["内部资料", "{page}"]);
    expect(paragraph!.runs[0]!.st.startsWith("12pt, bold, #tx1")).toBe(true);
    expect(paragraph!.runs[1]!.st.startsWith("12pt, #tx1")).toBe(true);
  });

  test("图片的字节按内容记一份，键是 template: 加内容的哈希", () => {
    const [brand] = layers(BRAND);
    const [key, image] = [...brand!.images][0]!;
    expect(key).toMatch(/^template:[0-9a-f]{12}$/);
    expect(image!.type).toBe("image/png");
    expect(Buffer.from(image!.bytes).toString("base64")).toBe(PNG_BASE64);
  });

  test("圆角、自定义路径、主题色、调过的主题色、半透明、虚线、渐变、预设形状", () => {
    const [extras] = layers(EXTRAS);
    const byName = rounded(extras!.blocks) as Record<string, unknown>[];
    expect(byName[0]).toEqual({ rect: "", corner_radius: 10, bbox: [10, 10, 100, 40], fill: "#00AA00", _template: true });
    expect(byName[1]).toEqual({ path: "M0,100 L100,0 L200,100 Z", bbox: [10, 60, 200, 100], fill: "#123456", _template: true });
    expect(byName[2]!.fill).toBe("#254061");
    expect(byName[3]).toMatchObject({ fill: "#80accent2", stroke: "#tx1", line_width: 1, dash: "dashed" });
    const [stops, direction] = String(byName[4]!.fill).split("@");
    const list = stops!.split(",");
    expect([list.length, list[0], list[3], list[10], direction]).toEqual([11, "#FF0000", "#0000FF", "#00FF00", "90"]);
    expect(byName[5]).toEqual({ preset: "star5", text: "", bbox: [250, 170, 50, 50], fill: "#FFFFFF", _template: true });
    expect(byName.length).toBe(6);
  });

  test("藏起来的形状不读；表格和 emf 图片不读，各记一条中文提醒说清是哪个版式里的哪个", () => {
    const [extras] = layers(EXTRAS);
    expect(extras!.warnings).toEqual([
      `底版版式「${EXTRAS}」里的「grid」是表格，网页上没画`,
      `底版版式「${EXTRAS}」里的「vector」是 emf 图片，浏览器画不了，网页上没画`,
    ]);
  });

  test("版式没写底色用母版的；showMasterSp=0 的版式不读母版的形状", () => {
    const [blank, content, extras] = layers("Blank", "Title and Content", EXTRAS);
    expect(blank!.background).toEqual({ paint: "#336699" });
    expect(rounded(blank!.blocks)).toEqual([MASTER_BAND, { ellipse: "", bbox: [10, 10, 20, 20], fill: "#00AA00", _template: true }]);
    expect(content!.blocks).toEqual([]);
    expect(extras!.blocks.some(block => block.fill === "#CC0000")).toBe(false);
  });

  test("底色写 bgRef 时按主题的底色样式表查，颜色换成主题色的名字", () => {
    const template = makeTemplate(720, 405, {
      "ppt/slideMasters/slideMaster1.xml": text => text.replace(/<p:bg>[\s\S]*?<\/p:bg>/, '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg2"/></p:bgRef></p:bg>'),
    });
    const path = join(tempDir("layer-"), "base.pptx");
    writeFileSync(path, template);
    const presentation = sharedTemplate(path);
    const layer = readLayer(presentation, findLayout(presentation, "Blank")!, readTheme(presentation.pkg, presentation.part));
    expect(layer.background).toEqual({ paint: "#bg2" });
  });
});

describe("底版按文件缓存", () => {
  test("同一个文件没改过，拿到的是同一份；文件改了重新打开", () => {
    const path = join(tempDir("layer-"), "base.pptx");
    writeFileSync(path, makeTemplate());
    const first = sharedTemplate(path);
    expect(sharedTemplate(path)).toBe(first);
    writeFileSync(path, makeTemplate(800, 450));
    const second = sharedTemplate(path);
    expect(second).not.toBe(first);
    expect(second.slideSize()).toEqual([800 * 12700, 450 * 12700]);
  });
});
