import type { Element } from "@xmldom/xmldom";
import { describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  attempt,
  children,
  find,
  findAll,
  parse,
  renderSource,
  type Rendered,
  shapes,
  text,
} from "./forge.ts";
import { REPO } from "./harness.ts";

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";
const P15 = "http://schemas.microsoft.com/office/powerpoint/2012/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const INNER_LAYOUT = "品牌内页";
const EMPTY_TEMPLATE = join(REPO, "src", "pptx", "pptx-defaults", "default.pptx");
const DECLARE = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="${P}"`;

type Edits = Readonly<Record<string, (text: string) => string>>;

function swap(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`做测试底版时没找到：${from}`);
  return text.replace(from, to);
}

function makeTemplate(more: Edits = {}): Uint8Array {
  const entries = unzipSync(readFileSync(EMPTY_TEMPLATE));
  const shape = (id: number, name: string, inner: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${inner}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="10160000" cy="508000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:sp>`;
  const sections =
    `<p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="${P14}"><p14:section name="S" id="{6B1D2E9A-0000-4000-8000-000000000001}">` +
    `<p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext>`;
  const guides = `<p:ext uri="{EFAFB233-063F-42B5-8137-9DF3F51BA10A}"><p15:sldGuideLst xmlns:p15="${P15}"><p15:guide id="1" orient="horz" pos="1800"/></p15:sldGuideLst></p:ext>`;
  const edits: Edits = {
    "ppt/presentation.xml": text =>
      swap(
        swap(
          swap(text, 'cx="9144000" cy="6858000"', 'cx="10160000" cy="5715000"'),
          "</p:sldMasterIdLst>",
          '</p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId90"/></p:sldIdLst>',
        ),
        "</p:presentation>",
        `<p:extLst>${sections}${guides}</p:extLst></p:presentation>`,
      ),
    "ppt/_rels/presentation.xml.rels": text =>
      swap(
        text,
        "</Relationships>",
        `<Relationship Id="rId90" Type="${REL}/slide" Target="slides/slide1.xml"/></Relationships>`,
      ),
    "[Content_Types].xml": text =>
      swap(
        text,
        "</Types>",
        '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>',
      ),
    "ppt/slideLayouts/slideLayout6.xml": text =>
      swap(
        swap(text, '<p:cSld name="Title Only">', `<p:cSld name="${INNER_LAYOUT}">`),
        "</p:spTree>",
        `${shape(9, "layout band", "")}</p:spTree>`,
      ),
    ...more,
  };
  for (const [name, edit] of Object.entries(edits))
    entries[name] = strToU8(edit(strFromU8(entries[name]!)));
  entries["ppt/slides/slide1.xml"] = strToU8(
    `<p:sld ${DECLARE}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      `${shape(2, "Title 1", '<p:ph type="ctrTitle"/>').replace("</p:sp>", "<p:txBody><a:bodyPr/><a:p><a:r><a:t>old slide</a:t></a:r></a:p></p:txBody></p:sp>")}` +
      `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
  );
  entries["ppt/slides/_rels/slide1.xml.rels"] = strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,
  );
  return zipSync(entries);
}

function source(panels: object[], header: object = {}): string {
  return JSON.stringify({ schema_version: "forge.v1", unit: "pt", ...header, panels });
}

function withTemplate(panels: object[], header: object = {}, template = makeTemplate()): Rendered {
  return renderSource(source(panels, { template: "base.pptx", ...header }), {
    "base.pptx": template,
  });
}

function related(rendered: Rendered, part: string, type: string): string {
  const slash = part.lastIndexOf("/");
  const rels = parse(
    rendered.files[`${part.slice(0, slash)}/_rels/${part.slice(slash + 1)}.rels`]!,
  );
  const target = children(rels)
    .find(rel => rel.getAttribute("Type") === `${REL}/${type}`)!
    .getAttribute("Target")!;
  const parts = `${part.slice(0, slash)}/${target}`.split("/");
  return parts
    .reduce<string[]>((path, step) => (step === ".." ? path.slice(0, -1) : [...path, step]), [])
    .join("/");
}

function xml(rendered: Rendered, part: string): Element {
  return parse(rendered.files[part]!);
}

function slideSize(rendered: Rendered): number[] {
  const size = find(xml(rendered, "ppt/presentation.xml"), "p:sldSz")!;
  return [Number(size.getAttribute("cx")) / 12700, Number(size.getAttribute("cy")) / 12700];
}

function layoutName(rendered: Rendered, slide: number): string {
  return find(
    xml(rendered, related(rendered, `ppt/slides/slide${slide}.xml`, "slideLayout")),
    "p:cSld",
  )!.getAttribute("name")!;
}

function isPlaceholder(shape: Element): boolean {
  return find(children(shape)[0], "p:nvPr/p:ph") !== undefined;
}

function guides(rendered: Rendered) {
  const deck = Array.from(
    xml(rendered, "ppt/presentation.xml").getElementsByTagNameNS(P15, "guide"),
  );
  const view = xml(rendered, related(rendered, "ppt/presentation.xml", "viewProps"));
  const common = find(view, "p:slideViewPr/p:cSldViewPr")!;
  const pairs = (list: Element[]) =>
    list.map(guide => [guide.getAttribute("orient") || "vert", guide.getAttribute("pos")]);
  return {
    deck: pairs(deck),
    shown: pairs(findAll(common, "p:guideLst/p:guide")),
    showGuides: common.getAttribute("showGuides") || null,
    first: deck[0],
  };
}

const GUIDES = [
  { orient: "v", pos: 49.5 },
  { orient: "v", pos: 910.5 },
  { orient: "h", pos: 13 },
];

describe("转 PPT 的底版", () => {
  test("用底版：留下版式、页面大小和主题，去掉底版里的页", () => {
    const rendered = withTemplate([{ blocks: [{ tbox: "hi", bbox: [10, 10, 100, 20] }] }]);
    expect(rendered.warnings).toEqual([]);
    expect(slideSize(rendered)).toEqual([800, 450]);
    expect(rendered.slides).toHaveLength(1);
    expect(shapes(rendered.slides[0]!).map(text)).toEqual(["hi"]);
    const layouts = Object.keys(rendered.files).filter(name =>
      /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(name),
    );
    expect(
      layouts.map(name => find(xml(rendered, name), "p:cSld")!.getAttribute("name")),
    ).toContain(INNER_LAYOUT);
    expect(
      xml(rendered, "ppt/presentation.xml").getElementsByTagNameNS(P14, "sectionLst"),
    ).toHaveLength(0);
    const theme = xml(rendered, related(rendered, "ppt/presentation.xml", "theme"));
    expect(
      find(theme, "a:themeElements/a:fontScheme/a:minorFont/a:latin")!.getAttribute("typeface"),
    ).toBe("Calibri");
  });

  test("文档写的宽和底版不同，用底版的", () => {
    const rendered = withTemplate([{ blocks: [] }], { width: 960, height: 450 });
    expect(rendered.warnings).toEqual([
      "width 960 differs from the template's 800; the template's is used",
    ]);
    expect(slideSize(rendered)[0]).toBe(800);
  });

  test("底版不存在就报错", () => {
    const done = attempt(source([{ blocks: [] }], { template: "nowhere.pptx" }));
    expect(done.code).toBe(1);
    expect(done.err).toContain("cannot open template");
    expect(done.wrote).toBe(false);
  });

  test("页按名字用版式，不带占位框", () => {
    const hi = { tbox: "hi", bbox: [10, 10, 100, 20] };
    const rendered = withTemplate([
      { layout: "Title Slide", blocks: [hi] },
      { layout: INNER_LAYOUT, blocks: [hi] },
      { blocks: [hi] },
      { layout: "不存在", blocks: [hi] },
    ]);
    expect(rendered.warnings).toEqual([
      "[slide 4] layout '不存在' not found; used the blank layout",
    ]);
    expect([1, 2, 3, 4].map(slide => layoutName(rendered, slide))).toEqual([
      "Title Slide",
      INNER_LAYOUT,
      "Blank",
      "Blank",
    ]);
    for (const slide of rendered.slides) {
      expect(shapes(slide).map(text)).toEqual(["hi"]);
      expect(shapes(slide).filter(isPlaceholder)).toEqual([]);
    }
    const inner = xml(rendered, related(rendered, "ppt/slides/slide2.xml", "slideLayout"));
    expect(
      shapes(inner)
        .filter(shape => !isPlaceholder(shape))
        .map(shape => find(children(shape)[0], "p:cNvPr")!.getAttribute("name")),
    ).toEqual(["layout band"]);
  });

  test("空白版式也认中文名", () => {
    const template = makeTemplate({
      "ppt/slideLayouts/slideLayout2.xml": text =>
        swap(text, '<p:cSld name="Title and Content">', '<p:cSld name="空白">'),
    });
    expect(layoutName(withTemplate([{ blocks: [] }], {}, template), 1)).toBe("空白");
  });
});

describe("转 PPT 的参考线", () => {
  test.each([true, false])("参考线替换掉原有的并显示出来（用底版：%p）", withBase => {
    const rendered = withBase
      ? withTemplate([{ blocks: [] }], { guides: GUIDES })
      : renderSource(source([{ blocks: [] }], { guides: GUIDES }));
    const expected = [
      ["vert", "396"],
      ["vert", "7284"],
      ["horz", "104"],
    ];
    const found = guides(rendered);
    expect([found.deck, found.shown, found.showGuides]).toEqual([expected, expected, "1"]);
    expect([found.first!.getAttribute("id"), found.first!.getAttribute("userDrawn")]).toEqual([
      "1",
      "1",
    ]);
  });

  test("不写参考线，底版自己的留着", () => {
    const found = guides(withTemplate([{ blocks: [] }]));
    expect([found.deck, found.shown, found.showGuides]).toEqual([
      [["horz", "1800"]],
      [
        ["horz", "2160"],
        ["vert", "2880"],
      ],
      null,
    ]);
  });

  test("底版没有页面视图设置就补上", () => {
    const template = makeTemplate({
      "ppt/viewProps.xml": () =>
        `<p:viewPr ${DECLARE}><p:normalViewPr/><p:gridSpacing cx="1" cy="1"/></p:viewPr>`,
    });
    const rendered = withTemplate([{ blocks: [] }], { guides: GUIDES }, template);
    const view = xml(rendered, related(rendered, "ppt/presentation.xml", "viewProps"));
    expect(children(view).map(kid => kid.localName)).toEqual([
      "normalViewPr",
      "slideViewPr",
      "gridSpacing",
    ]);
    expect(find(view, "p:slideViewPr/p:cSldViewPr/p:cViewPr")).toBeDefined();
  });

  test("参考线方向写错就报错", () => {
    const done = attempt(source([{ blocks: [] }], { guides: [{ orient: "x", pos: 1 }] }));
    expect(done.code).toBe(1);
    expect(done.err).toMatch(/^error: .*guides/m);
    expect(done.wrote).toBe(false);
  });
});

describe("转 PPT 的语言标记", () => {
  const blocks = [
    { tbox: "Scope 说明", bbox: [10, 10, 200, 40] },
    { tbox: { runs: ["page ", { field: "page" }, { text: "a\u000bb" }] }, bbox: [10, 60, 200, 40] },
    { table: [["Brand", "品牌"]], bbox: [10, 120, 200, 40], row_heights: [40] },
  ];
  const runProperties = (root: Element) =>
    findAll(root, ".//a:rPr").concat(
      findAll(root, ".//a:endParaRPr"),
      findAll(root, ".//a:defRPr"),
    );
  const tags = (root: Element) =>
    new Set(
      runProperties(root).map(
        properties =>
          `${properties.getAttribute("lang")}|${properties.getAttribute("altLang") || ""}`,
      ),
    );

  test("写了 lang：页上和讲稿里每段字都标上", () => {
    const rendered = renderSource(
      source([{ memo: "Notes 备注\nsecond", blocks }], { lang: "zh-CN" }),
    );
    const notes = xml(rendered, related(rendered, "ppt/slides/slide1.xml", "notesSlide"));
    for (const root of [rendered.slides[0]!, notes]) {
      for (const holder of [
        ...findAll(root, ".//a:r"),
        ...findAll(root, ".//a:br"),
        ...findAll(root, ".//a:fld"),
      ])
        expect(children(holder)[0]!.localName).toBe("rPr");
      expect(tags(root)).toEqual(new Set(["zh-CN|en-US"]));
    }
    expect(runProperties(notes).length).toBeGreaterThanOrEqual(2);
  });

  test("没写 lang：每段字自己判断，只有英文的标 en-US", () => {
    const rendered = renderSource(source([{ memo: "Notes 备注\nsecond", blocks }]));
    const own = runProperties(rendered.slides[0]!).filter(properties =>
      properties.getAttribute("lang"),
    );
    expect(
      new Set(
        own.map(
          properties =>
            `${properties.getAttribute("lang")}|${properties.getAttribute("altLang") || ""}`,
        ),
      ),
    ).toEqual(new Set(["en-US|", "zh-CN|"]));
  });
});
