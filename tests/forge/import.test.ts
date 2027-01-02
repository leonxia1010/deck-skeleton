import { describe, expect, test } from "bun:test";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { strFromU8, unzipSync } from "fflate";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freePort, hasChrome, REPO, spawn, tempDir } from "../harness.ts";
import { Shown } from "../../src/forge/book.ts";
import { edit } from "../../src/forge/edit.ts";
import { editState } from "../../src/forge/store.ts";
import { BRAND, editTemplate, emu, EXTRAS, makeTemplate, NIGHT, twoMasters } from "../template.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
type Raw = Record<string, any>;
const EVERY = [
  "Title Slide",
  "Title and Content",
  EXTRAS,
  "Two Content",
  "Comparison",
  BRAND,
  "Blank",
  "Content with Caption",
  "Picture with Caption",
  "Title and Vertical Text",
  "Vertical Title and Text",
];

const forge = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);
const readJson = (dir: string, name: string): Raw =>
  JSON.parse(readFileSync(join(dir, name), "utf8"));
const writeJson = (dir: string, name: string, value: unknown) =>
  writeFileSync(join(dir, name), JSON.stringify(value));
const own = (id: string, extra: Raw = {}) => ({
  ...extra,
  zh: { blocks: [{ id, rect: "", bbox: [100, 100, 50, 50] }] },
});

function deck(
  json: Raw = {
    title: "试稿",
    pptx: { template: "base.pptx", layout: "Blank", layouts: { b: BRAND } },
  },
): string {
  const dir = tempDir("forge-import-");
  mkdirSync(join(dir, "pages"));
  writeJson(dir, "deck.json", json);
  writeJson(dir, "deck.forge", {
    schema: "deck.v1",
    width: 960,
    height: 540,
    langs: ["zh"],
    master: { zh: [{ id: "page", tbox: { runs: [{ field: "page" }] }, bbox: [600, 380, 60, 16] }] },
  });
  writeJson(dir, "pages/01-a.forge", { zh: { blocks: [] } });
  writeJson(dir, "pages/02-b.forge", { zh: { blocks: [] } });
  writeFileSync(join(dir, "base.pptx"), makeTemplate());
  return dir;
}

function imported(): string {
  const dir = deck();
  const done = forge(dir, "import-template", "base.pptx");
  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  return dir;
}

const sections = (dir: string) =>
  readFileSync(join(dir, "index.html"), "utf8").match(/<section [\s\S]*?<\/section>/g)!;
const names = (xml: string) =>
  [...xml.matchAll(/<p:cNvPr id="\d+" name="([^"]*)"/g)]
    .map(m => m[1]!)
    .filter(name => name && !/Placeholder|^Title/.test(name));

function pptx(dir: string): Record<string, string> {
  const done = forge(dir, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx"));
  expect(done.code).toBe(0);
  return Object.fromEntries(
    Object.entries(unzipSync(readFileSync(join(dir, "out.pptx"))))
      .filter(([name]) => name.endsWith(".xml") || name.endsWith(".rels"))
      .map(([name, bytes]) => [name, strFromU8(bytes)]),
  );
}

const layoutXml = (files: Record<string, string>, name: string) =>
  Object.entries(files).find(
    ([part, xml]) => part.startsWith("ppt/slideLayouts/") && xml.includes(`<p:cSld name="${name}"`),
  )![1];

describe("导入客户模板", () => {
  test("母版和版式分开搬进 deck.forge，每块带 from；占位符不搬；图片进 assets/master/；主题和画布抄过来", () => {
    const dir = imported();
    const raw = readJson(dir, "deck.forge");
    expect([raw.width, raw.height]).toEqual([720, 405]);
    expect(raw.imported).toMatch(/^[0-9a-f]{16}$/);
    expect(raw.theme.colors.accent1).toMatch(/^#[0-9A-F]{6}$/);
    expect(raw.theme.fonts.minor.latin).toBeTruthy();
    expect(raw.master.bg_color).toBe("#336699");
    expect(raw.master.zh.map((b: Raw) => b.from ?? b.id)).toEqual([30, "page"]);
    expect(Object.keys(raw.layouts)).toEqual(EVERY);
    expect(raw.layouts["Title Slide"]).toEqual({ from: "Title Slide", zh: [] });
    expect(raw.layouts["Title and Content"]).toEqual({
      from: "Title and Content",
      master: false,
      zh: [],
    });
    const brand = raw.layouts[BRAND];
    expect(brand.bg_color).toBe("#F7F7F7");
    expect(brand.zh.map((b: Raw) => b.from)).toEqual([4, 5, 6, 20, 8]);
    expect(JSON.stringify(raw.layouts)).not.toContain("Click to edit");
    expect(raw.layouts[EXTRAS].master).toBe(false);
    const image = brand.zh[1].image as string;
    expect(image).toMatch(/^assets\/master\/[0-9a-f]{12}\.png$/);
    expect(existsSync(join(dir, image))).toBe(true);
  });

  test("deck.json 的 pptx.layout、pptx.layouts 搬到各页的 layout，从 deck.json 拿掉；清单打印出来", () => {
    const dir = deck();
    const done = forge(dir, "import-template", "base.pptx");
    expect([
      readJson(dir, "pages/01-a.forge").layout,
      readJson(dir, "pages/02-b.forge").layout,
    ]).toEqual(["Blank", BRAND]);
    expect(readJson(dir, "deck.json").pptx).toEqual({ template: "base.pptx" });
    expect(done.out).toContain("已导入模板 base.pptx：画布 720×405");
    expect(done.out).toContain(`版式「${BRAND}」：底色 #F7F7F7，搬了 5 块`);
    expect(
      done.out
        .split("\n")
        .filter(line => line.startsWith("版式「"))
        .map(line => /「(.+?)」/.exec(line)![1]),
    ).toEqual(EVERY);
    expect(done.out).toContain("版式「Title Slide」：没有要搬的块\n");
    expect(done.out).toContain("版式「Title and Content」：不显示母版，没有要搬的块\n");
    expect(done.out).not.toContain("没搬的版式");
    expect(done.out).toContain(
      `原件 2 个：版式「${EXTRAS}」的「grid」（表格）、版式「${EXTRAS}」的「vector」（空的 emf 图片）`,
    );
    expect(done.out).toContain("模板的页码占位符没搬：母版里在 [");
    expect(done.out).toContain("页面的版式：2 页写上了 layout");
  });

  test("稿子里已经有页面、画布又和模板不一样，停下说明，不改文件", () => {
    const dir = deck();
    writeJson(dir, "pages/01-a.forge", own("a"));
    const before = readFileSync(join(dir, "deck.forge"), "utf8");
    const done = forge(dir, "import-template", "base.pptx");
    expect(done.code).toBe(1);
    expect(done.err).toContain("模板的画布是 720×405，稿子是 960×540");
    expect(readFileSync(join(dir, "deck.forge"), "utf8")).toBe(before);
  });

  test("色标不等距的渐变：补出来的中间色和 PowerPoint 一样按直线混色，红到蓝的三分之一处是 #AA0055", () => {
    const fade = readJson(imported(), "deck.forge").layouts[EXTRAS].zh.find(
      (b: Raw) => b.from === 54,
    );
    expect(fade.fill.split("@")[0].split(",").slice(0, 5)).toEqual([
      "#FF0000",
      "#AA0055",
      "#5500AA",
      "#0000FF",
      "#0024DB",
    ]);
  });

  test("模板有两个母版：第二个母版下的版式按它自己母版的主题和颜色对照表算成具体颜色", () => {
    const dir = deck({ title: "试稿" });
    writeFileSync(join(dir, "base.pptx"), twoMasters());
    writeJson(dir, "pages/01-a.forge", { layout: NIGHT, zh: { blocks: [] } });
    expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
    const night = readJson(dir, "deck.forge").layouts[NIGHT];
    const by = (id: number) => night.zh.find((b: Raw) => b.from === id);
    expect([31, 41, 42].map(id => by(id).fill)).toEqual(["#FF00FF", "#FF00FF", "#000000"]);
    expect(by(43).rect[0].runs[0].st).toContain("#FFFFFF");
    expect(night.bg_color).toBe("#336699");
  });

  test("模板用图片做底：母版和版式写成 bg_image，不再生成一块图片；导入清单说有底图", () => {
    const blip =
      '<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rId95"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>';
    const rel =
      '<Relationship Id="rId95" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/dot.png"/></Relationships>';
    const dir = deck();
    writeFileSync(
      join(dir, "base.pptx"),
      editTemplate(makeTemplate(), {
        "ppt/slideMasters/slideMaster1.xml": text => text.replace(/<p:bg>.*?<\/p:bg>/, blip),
        "ppt/slideMasters/_rels/slideMaster1.xml.rels": text =>
          text.replace("</Relationships>", rel),
        "ppt/slideLayouts/slideLayout6.xml": text => text.replace(/<p:bg>.*?<\/p:bg>/, blip),
        "ppt/slideLayouts/_rels/slideLayout6.xml.rels": text =>
          text.replace("</Relationships>", rel),
      }),
    );
    const done = forge(dir, "import-template", "base.pptx");
    expect(done.code).toBe(0);
    const raw = readJson(dir, "deck.forge");
    for (const layer of [raw.master, raw.layouts[BRAND]]) {
      expect(layer.bg_image).toMatch(/^assets\/master\/[0-9a-f]{12}\.png$/);
      expect(layer.bg_color).toBeUndefined();
      expect(existsSync(join(dir, layer.bg_image))).toBe(true);
      expect(
        layer.zh.filter((b: Raw) => b.from === "bg" || (b.image && b.bbox?.[2] === 720)),
      ).toEqual([]);
    }
    expect(done.out).toContain(`版式「${BRAND}」：底图 ${raw.layouts[BRAND].bg_image}，搬了 5 块`);
  });
});

describe("原件", () => {
  test("读不了的形状成了原件：网页上是带名字的虚线框、有 data-id；PPTX 里原形状原样在，排在块的顺序里", () => {
    const dir = imported();
    writeJson(dir, "pages/01-a.forge", own("a", { layout: EXTRAS }));
    expect(forge(dir, "build").code).toBe(0);
    const [first] = sections(dir);
    expect(first).toMatch(
      /data-kind="keep" data-id="[^"]+" data-master data-layout="Section Header"[^>]*><div class="ph"[^>]*>grid<\/div>/,
    );
    const layout = layoutXml(pptx(dir), EXTRAS);
    expect(names(layout).slice(-2)).toEqual(["grid", "vector"]);
    expect(layout).toContain('uri="http://schemas.openxmlformats.org/drawingml/2006/table"');
    const ids = [...layout.matchAll(/<p:cNvPr id="(\d+)"/g)].map(m => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("放回原件后 PPTX 的结构完整：形状树开头还在，编号不重复，引用的图片和别的关系在这个部件的 rels 里都找得到", () => {
    const dir = imported();
    writeJson(dir, "pages/01-a.forge", own("a", { layout: EXTRAS }));
    writeJson(dir, "pages/02-b.forge", own("b", { layout: BRAND }));
    const files = pptx(dir);
    const drawn = Object.keys(files).filter(part =>
      /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(part),
    );
    for (const part of drawn) {
      const xml = files[part]!;
      expect(/<p:spTree>([\s\S]*)<\/p:spTree>/.exec(xml)![1]!).toMatch(
        /^<p:nvGrpSpPr>[\s\S]*?<\/p:nvGrpSpPr><p:grpSpPr/,
      );
      const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map(m => m[1]);
      expect(ids.length - new Set(ids).size).toBe(0);
      const rels = files[part.replace(/([^/]+)$/, "_rels/$1.rels")] ?? "";
      for (const [, id] of xml.matchAll(/r:(?:embed|id|link)="([^"]+)"/g))
        expect(rels).toContain(`Id="${id}"`);
    }
    const layout = layoutXml(files, EXTRAS);
    expect(names(layout).filter(name => name === "grid" || name === "vector")).toEqual([
      "grid",
      "vector",
    ]);
    const target = /Id="rId91"[^>]*Target="\.\.\/media\/([^"]+)"/.exec(
      files[
        `${Object.keys(files)
          .find(part => files[part] === layout)!
          .replace(/([^/]+)$/, "_rels/$1.rels")}`
      ]!,
    )![1];
    expect(Object.keys(unzipSync(readFileSync(join(dir, "out.pptx"))))).toContain(
      `ppt/media/${target}`,
    );
  });

  test("删掉原件这块，网页和 PPTX 里都没有了", () => {
    const dir = imported();
    writeJson(dir, "pages/01-a.forge", own("a", { layout: EXTRAS }));
    const raw = readJson(dir, "deck.forge");
    raw.layouts[EXTRAS].zh = raw.layouts[EXTRAS].zh.filter((b: Raw) => b.name !== "grid");
    writeJson(dir, "deck.forge", raw);
    expect(forge(dir, "build").code).toBe(0);
    expect(sections(dir)[0]).not.toContain(">grid<");
    expect(names(layoutXml(pptx(dir), EXTRAS))).not.toContain("grid");
  });

  test("模板版式里两个形状编号相同：每个只画一次；删掉原件，PPTX 里就没有它", () => {
    const table =
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="70" name="客户表格"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(100)}" cy="${emu(50)}"/></p:xfrm>` +
      `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="${emu(100)}"/></a:tblGrid><a:tr h="${emu(50)}"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    const red = `<p:sp><p:nvSpPr><p:cNvPr id="70" name="红块"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(500)}" y="${emu(300)}"/><a:ext cx="${emu(60)}" cy="${emu(40)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></p:spPr></p:sp>`;
    for (const order of [
      [table, red],
      [red, table],
    ]) {
      const dir = deck();
      writeFileSync(
        join(dir, "base.pptx"),
        editTemplate(makeTemplate(), {
          "ppt/slideLayouts/slideLayout6.xml": text =>
            text.replace("</p:spTree>", `${order.join("")}</p:spTree>`),
        }),
      );
      expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
      const count = (xml: string) => [
        names(xml).filter(name => name === "客户表格").length,
        (xml.match(/<a:srgbClr val="FF0000"\/>/g) ?? []).length,
      ];
      expect(count(layoutXml(pptx(dir), BRAND))).toEqual([1, 1]);
      const raw = readJson(dir, "deck.forge");
      raw.layouts[BRAND].zh = raw.layouts[BRAND].zh.filter((b: Raw) => b.keep === undefined);
      writeJson(dir, "deck.forge", raw);
      expect(count(layoutXml(pptx(dir), BRAND))).toEqual([0, 1]);
    }
  });

  test("原件只能写在母版和版式里，写在页面上报错", () => {
    const dir = imported();
    writeJson(dir, "pages/01-a.forge", {
      zh: { blocks: [{ id: "k", keep: 60, bbox: [0, 0, 10, 10] }] },
    });
    const done = forge(dir, "build");
    expect(done.code).toBe(1);
    expect(done.err).toContain("原件只能在母版和版式里");
  });
});

describe("模板版式上的动画", () => {
  const effect = (id: number, spid: number) =>
    `<p:par><p:cTn id="${id}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${id + 1}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>` +
    `<p:par><p:cTn id="${id + 2}" presetID="1" presetClass="entr" presetSubtype="0" fill="hold" grpId="0" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id="${id + 3}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>` +
    `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
  const timing = (spids: readonly number[]) =>
    `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${spids.map((spid, k) => effect(3 + k * 4, spid)).join("")}</p:childTnLst></p:cTn>` +
    `<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>` +
    `<p:bldLst>${spids.map(spid => `<p:bldP spid="${spid}" grpId="0" animBg="1"/>`).join("")}</p:bldLst></p:timing>`;
  const animated = () => {
    const dir = deck();
    writeFileSync(
      join(dir, "base.pptx"),
      editTemplate(makeTemplate(), {
        "ppt/slideLayouts/slideLayout6.xml": text =>
          text.replace("</p:sldLayout>", `${timing([6, 21])}</p:sldLayout>`),
      }),
    );
    writeJson(dir, "pages/01-a.forge", { layout: BRAND, zh: { blocks: [] } });
    return dir;
  };
  const targets = (xml: string) =>
    [...xml.matchAll(/<p:(spTgt|bldP) spid="(\d+)"/g)].map(m => `${m[1]}:${m[2]}`);
  const idOf = (xml: string, name: string) =>
    new RegExp(`<p:cNvPr id="(\\d+)" name="${name}"`).exec(xml)![1];

  test("动画跟着原来那个形状；跟不上的那个清掉，导入清单里说一声", () => {
    const dir = animated();
    const done = forge(dir, "import-template", "base.pptx");
    expect(done.code).toBe(0);
    expect(done.out).toContain(
      `注意，模板版式「${BRAND}」上「mark」的动画转 PPTX 时去掉：它在组里`,
    );
    const rule = readJson(dir, "deck.forge").layouts[BRAND].zh.find((b: Raw) => b.from === 6).id;
    const layout = layoutXml(pptx(dir), BRAND);
    expect(targets(layout)).toEqual([`spTgt:${idOf(layout, rule)}`, `bldP:${idOf(layout, rule)}`]);
    expect(layout.match(/presetClass=/g)).toHaveLength(1);
  });

  test("删掉动画对着的那块，PPTX 里这个动画也没了", () => {
    const dir = animated();
    expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
    const raw = readJson(dir, "deck.forge");
    raw.layouts[BRAND].zh = raw.layouts[BRAND].zh.filter((b: Raw) => b.from !== 6);
    writeJson(dir, "deck.forge", raw);
    expect(layoutXml(pptx(dir), BRAND)).not.toContain("<p:timing");
  });
});

describe("重名的版式", () => {
  const twins = () => {
    const dir = deck({ title: "试稿" });
    writeFileSync(join(dir, "base.pptx"), twoMasters());
    writeJson(dir, "pages/01-a.forge", { layout: "Title Slide", zh: { blocks: [] } });
    writeJson(dir, "pages/02-b.forge", { layout: NIGHT, zh: { blocks: [] } });
    return dir;
  };
  const slideOn = (files: Record<string, string>, n: number) => {
    const part = `ppt/slideLayouts/${/Target="\.\.\/slideLayouts\/([^"]+)"/.exec(files[`ppt/slides/_rels/slide${n}.xml.rels`]!)![1]}`;
    return [
      /<p:cSld name="([^"]*)"/.exec(files[part]!)![1],
      /slideMasters\/([^"]+)"/.exec(files[part.replace(/([^/]+)$/, "_rels/$1.rels")]!)![1],
      names(files[part]!),
    ] as const;
  };

  test("同名的版式照样导入，后面的加序号；每个版式写 from 认回模板里的原版式；清单说原来叫什么、现在叫什么", () => {
    const dir = twins();
    const done = forge(dir, "import-template", "base.pptx");
    expect(done.code).toBe(0);
    const layouts = readJson(dir, "deck.forge").layouts;
    expect(layouts["Title Slide"].from).toBe("Title Slide");
    expect(layouts["Title Slide 2"].from).toEqual({ name: "Title Slide", nth: 2 });
    expect(Object.values<Raw>(layouts).every(l => l.from !== undefined)).toBe(true);
    expect(layouts["Title Slide 2"].zh.map((b: Raw) => b.from)).toContain(40);
    expect(done.out).toContain(
      "模板里不止一个版式叫「Title Slide」，第 2 个导入后改叫「Title Slide 2」",
    );
  });

  test("转 PPTX 按 from 找模板里的版式：改了名的版式还画在模板里原来那个版式上，PPTX 里用 deck.forge 的名字", () => {
    const dir = twins();
    expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
    const raw = readJson(dir, "deck.forge");
    raw.layouts = Object.fromEntries(
      Object.entries(raw.layouts).map(([name, layer]) => [
        name === "Title Slide 2" ? "夜标题" : name,
        layer,
      ]),
    );
    writeJson(dir, "deck.forge", raw);
    writeJson(dir, "pages/02-b.forge", { layout: "夜标题", zh: { blocks: [] } });
    const files = pptx(dir);
    expect(slideOn(files, 1).slice(0, 2)).toEqual(["Title Slide", "slideMaster1.xml"]);
    const [name, master, shapes] = slideOn(files, 2);
    expect([name, master]).toEqual(["夜标题", "slideMaster2.xml"]);
    expect(shapes).toContain(raw.layouts["夜标题"].zh.find((b: Raw) => b.from === 40).id);
  });

  test("--replace 按 from 对上次导入的版式：用户改过名的版式不当成新版式", () => {
    const dir = twins();
    expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
    const raw = readJson(dir, "deck.forge");
    raw.layouts = Object.fromEntries(
      Object.entries(raw.layouts).map(([name, layer]) => [
        name === "Title Slide 2" ? "夜标题" : name,
        layer,
      ]),
    );
    raw.layouts["夜标题"].zh.push({ id: "mine", rect: "", bbox: [0, 0, 10, 10] });
    writeJson(dir, "deck.forge", raw);
    const done = forge(dir, "import-template", "base.pptx", "--replace");
    expect(done.code).toBe(0);
    const after = readJson(dir, "deck.forge").layouts;
    expect(Object.keys(after)).toEqual(Object.keys(raw.layouts));
    expect(after["夜标题"].from).toEqual({ name: "Title Slide", nth: 2 });
    expect(after["夜标题"].zh.map((b: Raw) => b.from ?? b.id)).toEqual([
      ...raw.layouts["夜标题"].zh.filter((b: Raw) => b.from !== undefined).map((b: Raw) => b.from),
      "mine",
    ]);
  });

  test("以前导入的稿子版式没写 from：转 PPTX 按版式自己的名字找，--replace 也按名字对上，之后写上 from", () => {
    const dir = imported();
    const raw = readJson(dir, "deck.forge");
    for (const layer of Object.values(raw.layouts) as Raw[]) delete layer.from;
    writeJson(dir, "deck.forge", raw);
    writeJson(dir, "pages/01-a.forge", own("a", { layout: BRAND }));
    expect(names(layoutXml(pptx(dir), BRAND))).toContain(raw.layouts[BRAND].zh[0].id);
    expect(forge(dir, "import-template", "base.pptx", "--replace").code).toBe(0);
    const after = readJson(dir, "deck.forge").layouts;
    expect(Object.keys(after)).toEqual(Object.keys(raw.layouts));
    expect(after[BRAND].from).toBe(BRAND);
  });
});

describe("重新导入", () => {
  test("不加 --replace 只列出会换掉什么，不写文件", () => {
    const dir = imported();
    const files = () => [
      readFileSync(join(dir, "deck.forge"), "utf8"),
      readFileSync(join(dir, "deck.json"), "utf8"),
      readdirSync(join(dir, "assets", "master")).join(),
    ];
    const before = files();
    writeFileSync(
      join(dir, "base.pptx"),
      makeTemplate(720, 405, { "ppt/slideLayouts/slideLayout7.xml": text => text }),
    );
    const done = forge(dir, "import-template", "base.pptx");
    expect(done.code).toBe(0);
    expect(done.out).toContain("加 --replace 会这样换");
    expect(done.out).toContain("母版：换掉来自模板的 1 块，换上 1 块；留下自己加的 1 块（page）");
    expect(done.out).toContain("没写任何文件");
    expect(files()).toEqual(before);
  });

  test("加了 --replace：带 from 的换成新模板的，自己加的块留下", () => {
    const dir = imported();
    const raw = readJson(dir, "deck.forge");
    raw.layouts[BRAND].zh.push({ id: "mine", rect: "", bbox: [0, 0, 10, 10] });
    writeJson(dir, "deck.forge", raw);
    writeFileSync(
      join(dir, "base.pptx"),
      makeTemplate(720, 405, { "ppt/slideLayouts/slideLayout7.xml": text => text }),
    );
    const done = forge(dir, "import-template", "base.pptx", "--replace");
    expect(done.code).toBe(0);
    const after = readJson(dir, "deck.forge");
    expect(after.layouts.Blank.zh).toEqual([]);
    expect(after.layouts[BRAND].zh.map((b: Raw) => b.from ?? b.id)).toEqual([
      4,
      5,
      6,
      20,
      8,
      "mine",
    ]);
    expect(after.master.zh.map((b: Raw) => b.from ?? b.id)).toEqual([30, "page"]);
  });

  test("--replace 时版式有增有减：清单每一行和写进 deck.forge 的对得上，被拿掉东西的版式也说", () => {
    const dir = imported();
    const raw = readJson(dir, "deck.forge");
    raw.layouts[BRAND].zh.push({ id: "mine", rect: "", bbox: [0, 0, 10, 10] });
    writeJson(dir, "deck.forge", raw);
    writeFileSync(
      join(dir, "base.pptx"),
      editTemplate(makeTemplate(), {
        "ppt/slideLayouts/slideLayout6.xml": text =>
          text.replace(`name="${BRAND}"`, 'name="新内页"'),
      }),
    );
    const done = forge(dir, "import-template", "base.pptx", "--replace");
    expect(done.code).toBe(0);
    const after = readJson(dir, "deck.forge");
    expect(after.layouts[BRAND].zh.map((b: Raw) => b.id)).toEqual(["mine"]);
    expect(after.layouts.新内页.zh.every((b: Raw) => b.from !== undefined)).toBe(true);
    const lines = done.out.split("\n");
    expect(lines.filter(line => line.startsWith(`版式「${BRAND}」`))).toEqual([
      `版式「${BRAND}」：新模板里没有，拿掉了来自模板的 5 块，留下自己加的 1 块（mine）`,
    ]);
    expect(lines.filter(line => line.startsWith("版式「新内页」"))).toEqual([
      "版式「新内页」：新加的，底色 #F7F7F7，搬了 5 块",
    ]);
  });
});

describe("在网页上管过版式以后再导入", () => {
  test("复制出来的版式也换成新模板的，原件还在，自己加的块留下，块 id 不重名；两个版式都还认同一个模板版式", () => {
    const dir = imported();
    const twin = `${EXTRAS} 副本`;
    manage(dir, { op: "layout-copy", layout: EXTRAS, value: twin });
    const raw = readJson(dir, "deck.forge");
    raw.layouts[twin].zh.push({ id: "mine", rect: "", bbox: [0, 0, 10, 10] });
    writeJson(dir, "deck.forge", raw);
    const plan = forge(dir, "import-template", "base.pptx");
    const count = raw.layouts[EXTRAS].zh.length;
    expect(plan.out).toContain(
      `版式「${twin}」：换掉来自模板的 ${count} 块，换上 ${count} 块；留下自己加的 1 块（mine）`,
    );
    const done = forge(dir, "import-template", "base.pptx", "--replace");
    expect([done.code, done.err]).toEqual([0, ""]);
    const after = readJson(dir, "deck.forge").layouts;
    expect(Object.keys(after)).toEqual(Object.keys(raw.layouts));
    const from = (name: string) => after[name].zh.map((b: Raw) => b.from ?? b.keep ?? b.id);
    expect(from(twin)).toEqual([...from(EXTRAS), "mine"]);
    expect([after[twin].from, after[EXTRAS].from, after[twin].master]).toEqual([
      EXTRAS,
      EXTRAS,
      false,
    ]);
    expect(forge(dir, "build").code).toBe(0);
    expect(layoutXml(checked(dir), twin)).toContain('name="grid"');
  });

  test("以前导入、缺了只有占位符的版式：预告里列成新加，不写文件；加 --replace 照模板的顺序插进去，已有的、改过名的、复制的、自己建的（空的也算）一样不动；再跑一次没有新加的", () => {
    const dir = imported();
    const old = readJson(dir, "deck.forge");
    old.layouts = Object.fromEntries(
      Object.entries(old.layouts).filter(([name]) => [EXTRAS, BRAND, "Blank"].includes(name)),
    );
    writeJson(dir, "deck.forge", old);
    manage(
      dir,
      { op: "layout-add", layout: EXTRAS, value: "版式 1" },
      { op: "rename", layout: "版式 1", value: "过渡页" },
      { op: "layout-copy", layout: BRAND, value: "内页二" },
      { op: "rename", layout: BRAND, value: "正文" },
      { op: "layout-add", value: "版式 1" },
    );
    const raw = readJson(dir, "deck.forge");
    expect(Object.keys(raw.layouts)).toEqual([
      EXTRAS,
      "过渡页",
      "正文",
      "内页二",
      "Blank",
      "版式 1",
    ]);
    const before = readFileSync(join(dir, "deck.forge"), "utf8");
    const plan = forge(dir, "import-template", "base.pptx");
    const added = EVERY.filter(name => ![EXTRAS, BRAND, "Blank"].includes(name));
    expect(
      plan.out
        .split("\n")
        .filter(line => line.includes("新加"))
        .map(line => /「(.+?)」/.exec(line)![1]),
    ).toEqual(added);
    expect(plan.out).not.toMatch(/过渡页|版式 1/);
    expect(readFileSync(join(dir, "deck.forge"), "utf8")).toBe(before);
    const done = forge(dir, "import-template", "base.pptx", "--replace");
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toContain("版式「Two Content」：新加的，没有要搬的块\n");
    const after = readJson(dir, "deck.forge").layouts;
    expect(Object.keys(after)).toEqual([
      "Title Slide",
      "Title and Content",
      EXTRAS,
      "Two Content",
      "Comparison",
      "过渡页",
      "正文",
      "内页二",
      "Blank",
      "Content with Caption",
      "Picture with Caption",
      "Title and Vertical Text",
      "Vertical Title and Text",
      "版式 1",
    ]);
    for (const name of [EXTRAS, "过渡页", "正文", "Blank", "版式 1"])
      expect(after[name]).toEqual(raw.layouts[name]);
    expect(after["内页二"].zh.map((b: Raw) => b.from)).toEqual(
      raw.layouts["内页二"].zh.map((b: Raw) => b.from),
    );
    expect(forge(dir, "import-template", "base.pptx").out).not.toContain("新加");
  });

  test("在网页上删掉的版式，再导入时预告里点名，加 --replace 回到模板里的位置", () => {
    const dir = imported();
    manage(dir, { op: "layout-del", layout: "Two Content" });
    expect(forge(dir, "import-template", "base.pptx").out).toContain("版式「Two Content」：新加");
    expect(forge(dir, "import-template", "base.pptx", "--replace").code).toBe(0);
    expect(Object.keys(readJson(dir, "deck.forge").layouts)).toEqual(EVERY);
  });

  test("自己建的版式占了模板里的名字：两个都在，清单说模板里那个改叫什么", () => {
    const dir = imported();
    manage(
      dir,
      { op: "layout-del", layout: "Comparison" },
      { op: "layout-add", value: "Comparison" },
    );
    const done = forge(dir, "import-template", "base.pptx", "--replace");
    const layouts = readJson(dir, "deck.forge").layouts;
    expect([layouts.Comparison.from, layouts["Comparison 2"].from]).toEqual([null, "Comparison"]);
    expect(done.out).toContain(
      "已经有叫「Comparison」的版式，模板里的这个导入后改叫「Comparison 2」",
    );
  });

  test("模板里的版式名带换行：名字原样留着，导入清单和 changes.md 里还是一行", () => {
    const dir = deck();
    writeFileSync(
      join(dir, "base.pptx"),
      editTemplate(makeTemplate(), {
        "ppt/slideLayouts/slideLayout11.xml": text =>
          text.replace('name="Vertical Title and Text"', 'name="竖排标题与&#x000a;文本"'),
      }),
    );
    expect(forge(dir, "import-template", "base.pptx").out).toContain(
      "\n版式「竖排标题与 文本」：没有要搬的块\n",
    );
    expect(Object.keys(readJson(dir, "deck.forge").layouts).at(-1)).toBe("竖排标题与\n文本");
    expect(layoutNames(checked(dir)).at(-1)).toMatch(/^竖排标题与&#(xa|10);文本$/i);
    manage(dir, { op: "layout-copy", layout: "竖排标题与\n文本", value: "竖排标题与\n文本 副本" });
    const notes = readFileSync(join(dir, "review", "changes.md"), "utf8");
    expect(notes).toContain("### 版式 竖排标题与 文本 副本（deck.forge）");
    expect(notes).toContain("[复制版式] 「竖排标题与 文本」→「竖排标题与 文本 副本」");
  });

  test("换了一份没有这些版式的模板：上次从模板搬来、现在空着、没页面用的拿掉，自己建的空版式留着", () => {
    const dir = imported();
    manage(
      dir,
      { op: "layout-add", value: "版式 1" },
      { op: "rename", layout: "版式 1", value: "过渡页" },
    );
    writeFileSync(
      join(dir, "base.pptx"),
      editTemplate(makeTemplate(), {
        "ppt/slideLayouts/slideLayout4.xml": text =>
          text.replace('name="Two Content"', 'name="两栏"'),
      }),
    );
    expect(forge(dir, "import-template", "base.pptx").out).toContain(
      "版式「Two Content」：新模板里没有，这个版式拿掉",
    );
    expect(forge(dir, "import-template", "base.pptx", "--replace").code).toBe(0);
    const layouts = Object.keys(readJson(dir, "deck.forge").layouts);
    expect(layouts).toEqual([
      ...EVERY.map(name => (name === "Two Content" ? "两栏" : name)),
      "过渡页",
    ]);
  });
});

describe("写了模板没导入、模板变了", () => {
  test("deck.json 写了模板但没导入：build、serve、pptx、pdf、check 都停下，提示跑 import-template；有上一次拼好的网页也停下", async () => {
    const dir = deck();
    writeFileSync(join(dir, "index.html"), "<p>上一次拼好的</p>");
    const port = String(await freePort());
    for (const args of [["build"], ["serve", "--port", port], ["pptx"], ["pdf"], ["check"]]) {
      const done = forge(dir, ...args);
      expect(done.code).toBe(1);
      expect(done.err).toContain(
        "deck.json 写了模板 base.pptx，还没导入。先跑：bun skeleton/cli.js import-template base.pptx",
      );
    }
  });

  test("模板文件和上次导入时不一样：build 和 check 提醒，稿子不变", () => {
    const dir = imported();
    expect(forge(dir, "build").out).not.toContain("和上次导入时不一样");
    const before = readFileSync(join(dir, "deck.forge"), "utf8");
    writeFileSync(
      join(dir, "base.pptx"),
      makeTemplate(720, 405, { "ppt/slideLayouts/slideLayout7.xml": text => text }),
    );
    const built = forge(dir, "build");
    expect(built.code).toBe(0);
    expect(built.out).toContain("注意，模板文件 base.pptx 和上次导入时不一样");
    if (hasChrome())
      expect(forge(dir, "check").out).toContain("注意，模板文件 base.pptx 和上次导入时不一样");
    expect(readFileSync(join(dir, "deck.forge"), "utf8")).toBe(before);
  });

  test("拼网页和 check 都点名打印原件", () => {
    const dir = imported();
    const built = forge(dir, "build");
    expect(built.out).toContain(
      `原件 2 个：版式「${EXTRAS}」的「grid」、版式「${EXTRAS}」的「vector」`,
    );
    if (hasChrome())
      expect(forge(dir, "check").out).toContain(`原件 2 个：版式「${EXTRAS}」的「grid」`);
  });
});

describe("主题字体", () => {
  const hans = (name: string) =>
    makeTemplate(720, 405, {
      "ppt/theme/theme1.xml": text =>
        text.replaceAll('script="Hans" typeface="宋体"', `script="Hans" typeface="${name}"`),
    });
  const fonts = (theme: string) => {
    const scheme = theme.slice(theme.indexOf("<a:fontScheme"), theme.indexOf("</a:fontScheme>"));
    return [...scheme.matchAll(/<a:ea typeface="([^"]*)"|script="Hans" typeface="([^"]*)"/g)].map(
      m => m[1] ?? m[2],
    );
  };

  test("模板主题的东亚字体空着、中文写在简体脚本字体里：导入时写进 deck.forge 的 ea，网页和 PPTX 都用它，清单打印出来", () => {
    const dir = deck();
    writeFileSync(join(dir, "base.pptx"), hans("甲宋"));
    const done = forge(dir, "import-template", "base.pptx");
    expect(done.out).toContain(
      "主题字体：标题 西文 Calibri、东亚文字 甲宋；正文 西文 Calibri、东亚文字 甲宋",
    );
    const raw = readJson(dir, "deck.forge");
    expect([raw.theme.fonts.major.ea, raw.theme.fonts.minor.ea]).toEqual(["甲宋", "甲宋"]);
    expect(forge(dir, "build").code).toBe(0);
    expect(readFileSync(join(dir, "index.html"), "utf8")).toContain(
      "&quot;Calibri&quot;, &quot;甲宋&quot;",
    );
    expect(fonts(pptx(dir)["ppt/theme/theme1.xml"]!)).toEqual(["甲宋", "甲宋", "甲宋", "甲宋"]);
  });

  test("导入后把外壳主题的中文字体改掉，网页和 PPTX 用的还是 deck.forge 写的", () => {
    const dir = deck();
    writeFileSync(join(dir, "base.pptx"), hans("甲宋"));
    forge(dir, "import-template", "base.pptx");
    writeFileSync(join(dir, "base.pptx"), hans("乙宋"));
    expect(forge(dir, "build").code).toBe(0);
    const html = readFileSync(join(dir, "index.html"), "utf8");
    expect([html.includes("甲宋"), html.includes("乙宋")]).toEqual([true, false]);
    expect(fonts(pptx(dir)["ppt/theme/theme1.xml"]!)).toEqual(["甲宋", "甲宋", "甲宋", "甲宋"]);
  });
});

const layoutNames = (files: Record<string, string>, master = "slideMaster1.xml") => {
  const rels = files[`ppt/slideMasters/_rels/${master}.rels`]!;
  return [
    ...files[`ppt/slideMasters/${master}`]!.matchAll(/<p:sldLayoutId [^>]*r:id="([^"]+)"/g),
  ].map(([, id]) => {
    const part = `ppt/slideLayouts/${new RegExp(`Id="${id}"[^>]*Target="\\.\\./slideLayouts/([^"]+)"`).exec(rels)![1]}`;
    return /<p:cSld name="([^"]*)"/.exec(files[part]!)![1]!;
  });
};
const partsIn = (files: Record<string, string>, folder: string) =>
  Object.keys(files).filter(part => new RegExp(`^ppt/${folder}/[^/]+\\.xml$`).test(part));
const onLayout = (files: Record<string, string>, n: number) =>
  /<p:cSld name="([^"]*)"/.exec(
    files[
      `ppt/slideLayouts/${/Target="\.\.\/slideLayouts\/([^"]+)"/.exec(files[`ppt/slides/_rels/slide${n}.xml.rels`]!)![1]}`
    ]!,
  )![1];
const checked = (dir: string) => {
  const files = pptx(dir);
  for (const [part, xml] of Object.entries(files)) {
    if (!part.endsWith(".rels")) continue;
    const base = part.replace(/_rels\/[^/]+$/, "");
    for (const [, target] of xml.matchAll(/Target="([^"]+\.xml)"/g))
      expect(Object.keys(files)).toContain(
        target!.startsWith("/") ? target!.slice(1) : join(base, target!),
      );
  }
  for (const [, part] of files["[Content_Types].xml"]!.matchAll(/PartName="\/([^"]+\.xml)"/g))
    expect(Object.keys(files)).toContain(part!);
  if (!Bun.which("officecli")) return files;
  const path = join(dir, `check-${Bun.randomUUIDv7()}.pptx`);
  cpSync(join(dir, "out.pptx"), path);
  const done = spawn(["officecli", "validate", path], dir);
  expect([done.code, done.out]).toEqual([0, expect.stringContaining("no errors found")]);
  return files;
};
const manage = (dir: string, ...ops: Raw[]) => {
  const shown = new Shown(dir);
  for (const op of ops)
    expect(
      edit(
        dir,
        { file: "deck.forge", rev: editState(dir, shown).revs["deck.forge"]!, ...op } as Parameters<
          typeof edit
        >[1],
        shown,
      ).change,
    ).toBeTruthy();
};

const only = (dir: string, ...kept: string[]) =>
  manage(
    dir,
    ...Object.keys(readJson(dir, "deck.forge").layouts)
      .filter(name => !kept.includes(name))
      .map(layout => ({ op: "layout-del", layout })),
  );

describe("在网页上给导入的版式改名", () => {
  const renamed = (dir: string, layout: string, value: string) => {
    const shown = new Shown(dir);
    expect(
      edit(
        dir,
        {
          file: "deck.forge",
          rev: editState(dir, shown).revs["deck.forge"]!,
          layout,
          op: "rename",
          value,
        },
        shown,
      ).change?.op,
    ).toBe("rename");
  };

  test("以前导入、没写 from 的版式改了名：PPTX 里叫新名字，还是模板里原来那个版式，原件、占位符和改名前一字不差", () => {
    const dir = imported();
    const raw = readJson(dir, "deck.forge");
    for (const layer of Object.values(raw.layouts) as Raw[]) delete layer.from;
    writeJson(dir, "deck.forge", raw);
    writeJson(dir, "pages/01-a.forge", own("a", { layout: EXTRAS }));
    const before = layoutXml(pptx(dir), EXTRAS);
    expect(before).toContain('name="grid"');
    expect(before).toContain("<p:ph ");
    renamed(dir, EXTRAS, "我的分节");
    expect([
      readJson(dir, "deck.forge").layouts["我的分节"].from,
      readJson(dir, "pages/01-a.forge").layout,
    ]).toEqual([EXTRAS, "我的分节"]);
    const files = pptx(dir);
    expect(layoutNames(files)).not.toContain(EXTRAS);
    expect(
      layoutXml(files, "我的分节").replace('<p:cSld name="我的分节"', `<p:cSld name="${EXTRAS}"`),
    ).toBe(before);
  });

  test("自己加的版式改了名：from 记着的名字模板里没有，PPTX 里照没有模板版式新建一个，画上自己的块，不报错", () => {
    const dir = imported();
    const raw = readJson(dir, "deck.forge");
    raw.layouts["手写"] = {
      zh: [{ id: "mine", rect: "", bbox: [10, 10, 40, 40], fill: "#accent1" }],
    };
    writeJson(dir, "deck.forge", raw);
    writeJson(dir, "pages/02-b.forge", { layout: "手写", zh: { blocks: [] } });
    renamed(dir, "手写", "手写页");
    expect(readJson(dir, "deck.forge").layouts["手写页"].from).toBe("手写");
    const done = forge(dir, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx"));
    expect([done.code, done.err]).toEqual([0, ""]);
    const files = pptx(dir);
    expect(names(layoutXml(files, "手写页"))).toEqual(["mine"]);
    expect(layoutNames(files).filter(name => name === "手写页" || name === "手写")).toEqual([
      "手写页",
    ]);
  });
});

describe("PPTX 里的版式和 deck.forge 里的一样", () => {
  test("模板里有、deck.forge 里没有的版式不再出现；顺序照 deck.forge；没选版式的页要用的那个空白版式排在最后；文件里不留没人用的部件", () => {
    const dir = imported();
    expect(layoutNames(checked(dir))).toEqual(EVERY);
    only(dir, EXTRAS, BRAND, "Blank");
    manage(
      dir,
      { op: "layout-add", layout: EXTRAS, value: "过渡页" },
      { op: "layout-del", layout: EXTRAS },
    );
    writeJson(dir, "pages/01-a.forge", { layout: "过渡页", zh: { blocks: [] } });
    const files = checked(dir);
    expect(layoutNames(files)).toEqual(["过渡页", BRAND, "Blank"]);
    expect(partsIn(files, "slideLayouts")).toHaveLength(3);
    expect([1, 2].map(n => onLayout(files, n))).toEqual(["过渡页", BRAND]);
    expect(names(layoutXml(files, "过渡页"))).toEqual([]);
    expect(layoutXml(files, "过渡页")).not.toContain("showMasterSp");
    writeJson(dir, "pages/01-a.forge", { zh: { blocks: [] } });
    expect(layoutNames(checked(dir))).toEqual(["过渡页", BRAND, "Blank", "Blank 2"]);
  });

  test("deck.forge 里一个版式都没有：母版下留一个空白版式，不带模板里原来的形状", () => {
    const dir = imported();
    for (const page of ["01-a", "02-b"])
      writeJson(dir, `pages/${page}.forge`, { zh: { blocks: [] } });
    only(dir);
    const files = checked(dir);
    expect(layoutNames(files)).toHaveLength(1);
    expect(partsIn(files, "slideLayouts").flatMap(part => names(files[part]!))).toEqual([]);
  });

  test("页面都选了版式：不多出空白版式", () => {
    const dir = imported();
    writeJson(dir, "pages/01-a.forge", { layout: BRAND, zh: { blocks: [] } });
    only(dir, BRAND);
    expect(layoutNames(checked(dir))).toEqual([BRAND]);
  });

  test("没用模板的稿子：自带空白模板里的版式也不出现，只有 deck.forge 里的", () => {
    const dir = deck({ title: "试稿" });
    manage(
      dir,
      { op: "layout-add", value: "版式 1" },
      { op: "layout-add", value: "版式 2" },
      { op: "layout-copy", layout: "版式 1", value: "版式 1 副本" },
    );
    for (const [page, layout] of [
      ["01-a", "版式 1 副本"],
      ["02-b", "版式 2"],
    ] as const)
      writeJson(dir, `pages/${page}.forge`, own(page, { layout }));
    const files = checked(dir);
    expect(layoutNames(files)).toEqual(["版式 1", "版式 1 副本", "版式 2"]);
    expect([1, 2].map(n => onLayout(files, n))).toEqual(["版式 1 副本", "版式 2"]);
  });

  test("模板有两个母版：第二个母版的版式删光了，这个母版也不留；还有在用的就留着它自己的那几个", () => {
    const dir = deck({ title: "试稿" });
    writeFileSync(join(dir, "base.pptx"), twoMasters());
    writeJson(dir, "pages/01-a.forge", { layout: NIGHT, zh: { blocks: [] } });
    expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
    const second = Object.entries<Raw>(readJson(dir, "deck.forge").layouts)
      .filter(([, l]) => typeof l.from === "object" || l.from === NIGHT)
      .map(([name]) => name);
    manage(
      dir,
      ...second.filter(name => name !== NIGHT).map(layout => ({ op: "layout-del", layout })),
    );
    expect(layoutNames(checked(dir), "slideMaster2.xml")).toEqual([NIGHT]);
    writeJson(dir, "pages/01-a.forge", { zh: { blocks: [] } });
    manage(dir, { op: "layout-del", layout: NIGHT });
    const files = checked(dir);
    expect(partsIn(files, "slideMasters")).toEqual(["ppt/slideMasters/slideMaster1.xml"]);
    expect(files["ppt/presentation.xml"]!.match(/<p:sldMasterId /g)).toHaveLength(1);
  });

  test("复制有原件的版式：副本是真的另一个版式，原件、占位符都在；原版式里把原件删了、或者整个原版式删了，副本里还在", () => {
    const dir = imported();
    manage(dir, { op: "layout-copy", layout: EXTRAS, value: `${EXTRAS} 副本` });
    writeJson(dir, "pages/01-a.forge", own("a", { layout: `${EXTRAS} 副本` }));
    const kept = (xml: string) => [
      xml.match(/name="grid"/g)?.length,
      xml.match(/name="vector"/g)?.length,
      xml.match(/<p:ph /g)?.length,
    ];
    const files = checked(dir);
    expect(layoutNames(files)).toEqual(
      EVERY.flatMap(name => (name === EXTRAS ? [EXTRAS, `${EXTRAS} 副本`] : [name])),
    );
    expect(onLayout(files, 1)).toBe(`${EXTRAS} 副本`);
    const whole = kept(layoutXml(files, EXTRAS));
    expect(whole).toEqual([1, 1, expect.any(Number)]);
    expect(kept(layoutXml(files, `${EXTRAS} 副本`))).toEqual(whole);
    const shown = new Shown(dir);
    const grid = readJson(dir, "deck.forge").layouts[EXTRAS].zh.find(
      (b: Raw) => b.name === "grid",
    ).id;
    edit(
      dir,
      {
        file: "deck.forge",
        rev: editState(dir, shown).revs["deck.forge"]!,
        layout: EXTRAS,
        lang: "zh",
        id: grid,
        op: "delete",
      },
      shown,
    );
    const thinner = checked(dir);
    expect(layoutXml(thinner, EXTRAS)).not.toContain('name="grid"');
    expect(kept(layoutXml(thinner, `${EXTRAS} 副本`))).toEqual(whole);
    manage(dir, { op: "layout-del", layout: EXTRAS });
    expect(kept(layoutXml(checked(dir), `${EXTRAS} 副本`))).toEqual(whole);
  });

  const themed =
    '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="20000"/><a:lumOff val="80000"/></a:schemeClr></a:solidFill><a:effectLst/></p:bgPr></p:bg>';
  const secret =
    '<p:sp><p:nvSpPr><p:cNvPr id="77" name="secret" hidden="1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>';
  const bare = (): Uint8Array =>
    editTemplate(twoMasters(), {
      "ppt/slideLayouts/slideLayout4.xml": text =>
        text
          .replace(/<p:cSld name="[^"]*">/, tag => tag + themed)
          .replace("</p:spTree>", `${secret}</p:spTree>`),
      "ppt/slideLayouts/slideLayout5.xml": text =>
        text.replace("<p:sldLayout ", '<p:sldLayout showMasterSp="1" '),
      "ppt/slideLayouts/slideLayout12.xml": text =>
        text.replace(/<p:sp><p:nvSpPr><p:cNvPr id="40"[\s\S]*?<\/p:sp>/, ""),
    });
  const flat = (xml: string) =>
    new XMLSerializer().serializeToString(
      new DOMParser().parseFromString(
        xml.replace(/<p:cSld name="[^"]*"/, "<p:cSld"),
        "application/xml",
      ),
    );
  const source = (dir: string): Record<string, string> =>
    Object.fromEntries(
      Object.entries(unzipSync(readFileSync(join(dir, "base.pptx"))))
        .filter(([name]) => /^ppt\/slideLayouts\/.*(xml|rels)$/.test(name))
        .map(([name, bytes]) => [name, strFromU8(bytes)]),
    );
  const links = (xml: string) =>
    [...xml.matchAll(/<Relationship [^>]*>/g)]
      .map(([tag]) =>
        ["Id", "Type", "Target"].map(key => new RegExp(`${key}="([^"]*)"`).exec(tag)![1]).join(" "),
      )
      .sort();
  const partOf = (files: Record<string, string>, name: string) =>
    Object.keys(files).filter(
      part =>
        /^ppt\/slideLayouts\/[^/]+$/.test(part) && files[part]!.includes(`<p:cSld name="${name}"`),
    );

  test("只有占位符的版式在 PPTX 里除了名字和模板一字不差：占位符、关系、跟着主题走的底色、第二个母版下的都是，改过名的、复制出来的也是；藏起来的形状不在里面，导入时点名", () => {
    const dir = deck({ title: "试稿" });
    writeFileSync(join(dir, "base.pptx"), bare());
    const template = source(dir),
      said = forge(dir, "import-template", "base.pptx");
    expect([said.code, said.out]).toEqual([
      0,
      expect.stringContaining("注意，模板版式「Two Content」的藏起来的形状 1 个（「secret」）没搬"),
    ]);
    manage(
      dir,
      { op: "rename", layout: "Two Content", value: "两栏" },
      { op: "layout-copy", layout: "两栏", value: "两栏 副本" },
    );
    const files = checked(dir);
    const same = [
      ["Title Slide", "slideLayout1.xml"],
      ["Title and Content", "slideLayout2.xml"],
      ["两栏", "slideLayout4.xml"],
      ["Comparison", "slideLayout5.xml"],
      ["Content with Caption", "slideLayout8.xml"],
      ["Picture with Caption", "slideLayout9.xml"],
      ["Title and Vertical Text", "slideLayout10.xml"],
      ["Vertical Title and Text", "slideLayout11.xml"],
      ["Title Slide 2", "slideLayout12.xml"],
    ] as const;
    for (const [name, was] of same) {
      const [part] = partOf(files, name);
      expect([name, flat(files[part!]!)]).toEqual([
        name,
        flat(template[`ppt/slideLayouts/${was}`]!.replace(secret, "")),
      ]);
      expect(links(files[part!.replace(/([^/]+)$/, "_rels/$1.rels")]!)).toEqual(
        links(template[`ppt/slideLayouts/_rels/${was}.rels`]!),
      );
    }
    const copy = files[partOf(files, "两栏 副本")[0]!]!;
    expect([
      copy.match(/<p:ph /g)?.length,
      copy.includes('<a:schemeClr val="accent1"><a:lumMod val="20000"/>'),
      copy.includes('name="secret"'),
    ]).toEqual([
      template["ppt/slideLayouts/slideLayout4.xml"]!.match(/<p:ph /g)!.length,
      true,
      false,
    ]);
  });

  test("只有占位符的版式改过：加了块、换了底色、改成不显示母版，PPTX 里照 deck.forge，占位符留着", () => {
    const dir = deck({ title: "试稿" });
    writeFileSync(join(dir, "base.pptx"), bare());
    expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
    const raw = readJson(dir, "deck.forge");
    raw.layouts["Title Slide"].zh.push({
      id: "mine",
      rect: "",
      bbox: [10, 10, 40, 40],
      fill: "#accent1",
    });
    raw.layouts["Two Content"].bg_color = "#112233";
    raw.layouts.Comparison.master = false;
    writeJson(dir, "deck.forge", raw);
    const files = checked(dir),
      xml = (name: string) => files[partOf(files, name)[0]!]!;
    expect(names(xml("Title Slide"))).toContain("mine");
    expect(xml("Two Content")).toContain('<a:srgbClr val="112233"/>');
    expect(xml("Comparison")).toContain('showMasterSp="0"');
    for (const name of ["Title Slide", "Two Content", "Comparison"])
      expect(xml(name)).toContain("<p:ph ");
  });

  test("没选版式的页：模板自带的空白版式只有占位符时直接用它，不多出一个", () => {
    const dir = deck({ title: "试稿" });
    writeFileSync(
      join(dir, "base.pptx"),
      makeTemplate(720, 405, { "ppt/slideLayouts/slideLayout7.xml": text => text }),
    );
    expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
    const files = checked(dir);
    expect(layoutNames(files)).toEqual(EVERY);
    expect([1, 2].map(n => onLayout(files, n))).toEqual(["Blank", "Blank"]);
  });
});

describe("导入模板时，没在用的方案和页一样算数", () => {
  const variant = (dir: string, page: string, raw: Raw) => {
    expect(forge(dir, "variant", "add", page).code).toBe(0);
    writeJson(dir, `pages/${page}~2.forge`, raw);
  };

  test("--replace 留着只有没在用的方案在用的版式，换成那个方案照样拼得出来；谁都不用的拿掉", () => {
    const dir = imported();
    variant(dir, "a", { ...own("mine"), layout: "Comparison" });
    writeFileSync(
      join(dir, "base.pptx"),
      editTemplate(makeTemplate(), {
        "ppt/slideLayouts/slideLayout5.xml": text =>
          text.replace(`name="Comparison"`, `name="新对比"`),
        "ppt/slideLayouts/slideLayout4.xml": text =>
          text.replace(`name="Two Content"`, `name="新两栏"`),
      }),
    );
    const done = forge(dir, "import-template", "base.pptx", "--replace");
    expect(done.out).toContain("版式「Two Content」：新模板里没有，这个版式拿掉了");
    expect(done.out).not.toContain("版式「Comparison」：新模板里没有，这个版式拿掉了");
    const { layouts } = readJson(dir, "deck.forge");
    expect(["Comparison" in layouts, "Two Content" in layouts]).toEqual([true, false]);
    expect(forge(dir, "variant", "use", "a", "2")).toMatchObject({ code: 0, err: "" });
    expect(readJson(dir, "pages/01-a.forge").layout).toBe("Comparison");
  });

  const beside = () => {
    const dir = deck();
    variant(dir, "a", own("m1"));
    return dir;
  };
  const resized = (dir: string) =>
    writeJson(dir, "deck.forge", { ...readJson(dir, "deck.forge"), width: 720, height: 405 });

  test("页是空的，只有没在用的方案里有内容：画布不一样就不导入", () => {
    const { code, err } = forge(beside(), "import-template", "base.pptx");
    expect(code).toBe(1);
    expect(err).toContain("画布是 720×405，稿子是 960×540，稿子里已经有页面");
  });

  test("deck.json 给页定的版式，没在用的方案也写上", () => {
    const dir = beside();
    resized(dir);
    expect(forge(dir, "import-template", "base.pptx").out).toContain(
      "没在用的方案也写上了 layout（a 的方案 2）",
    );
    expect(["pages/01-a.forge", "pages/a~2.forge"].map(file => readJson(dir, file).layout)).toEqual(
      ["Blank", "Blank"],
    );
  });

  test("搬进来的块，id 不和没在用的方案里的重", () => {
    const dir = beside();
    resized(dir);
    expect(forge(dir, "import-template", "base.pptx").code).toBe(0);
    expect(readJson(dir, "deck.forge").master.zh.map((b: Raw) => b.id)).toEqual(["m2", "page"]);
  });

  test("没在用的方案写坏了，不挡着导入", () => {
    const dir = deck();
    expect(forge(dir, "variant", "add", "a").code).toBe(0);
    writeFileSync(join(dir, "pages/a~2.forge"), "{ 写坏了");
    expect(forge(dir, "import-template", "base.pptx")).toMatchObject({ code: 0, err: "" });
    expect(readFileSync(join(dir, "pages/a~2.forge"), "utf8")).toBe("{ 写坏了");
  });
});
