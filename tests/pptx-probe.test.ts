import { DOMParser, type Element } from "@xmldom/xmldom";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";

const root = join(import.meta.dir, "..");
const NS = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  p15: "http://schemas.microsoft.com/office/powerpoint/2012/main",
  ss: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
  types: "http://schemas.openxmlformats.org/package/2006/content-types",
};
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument";
const SLIDE_WIDTH_PT = 960;
const OLD = "OLD-CONTENT-MARKER";

const declared = `xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"`;
const rels = (items: [string, string, string][]) =>
  `<Relationships xmlns="${NS.rels}">${items
    .map(
      ([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;
const layout = (name: string) =>
  `<p:sldLayout ${declared}><p:cSld name="${name}"><p:spTree/></p:cSld></p:sldLayout>`;
const oldSlide = `<p:sld ${declared}><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${OLD}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;

function fixture(): Uint8Array {
  const override = (part: string, type: string) =>
    `<Override PartName="${part}" ContentType="${TYPE}.${type}"/>`;
  const files: Record<string, string> = {
    "[Content_Types].xml":
      `<Types xmlns="${NS.types}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Default Extension="xlsx" ContentType="${TYPE}.spreadsheetml.sheet"/>` +
      override("/ppt/presentation.xml", "presentationml.presentation.main+xml") +
      override("/ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster+xml") +
      override("/ppt/slideLayouts/slideLayout1.xml", "presentationml.slideLayout+xml") +
      override("/ppt/slideLayouts/slideLayout2.xml", "presentationml.slideLayout+xml") +
      override("/ppt/theme/theme1.xml", "theme+xml") +
      override("/ppt/viewProps.xml", "presentationml.viewProps+xml") +
      override("/ppt/slides/slide1.xml", "presentationml.slide+xml") +
      override("/ppt/slides/slide2.xml", "presentationml.slide+xml") +
      override("/ppt/notesSlides/notesSlide1.xml", "presentationml.notesSlide+xml") +
      override("/ppt/charts/chart1.xml", "drawingml.chart+xml") +
      `</Types>`,
    "_rels/.rels": rels([["rId1", "officeDocument", "ppt/presentation.xml"]]),
    "ppt/presentation.xml":
      `<p:presentation ${declared}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>` +
      `<p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="300" r:id="rId3"/></p:sldIdLst>` +
      `<p:sldSz cx="${SLIDE_WIDTH_PT * 12700}" cy="${540 * 12700}"/><p:notesSz cx="6858000" cy="9144000"/>` +
      `<p:custShowLst><p:custShow name="${OLD}" id="0"><p:sldLst><p:sld r:id="rId2"/></p:sldLst></p:custShow></p:custShowLst>` +
      `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="${OLD}" id="{00000000-0000-0000-0000-000000000000}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext>` +
      `<p:ext uri="{EFAFB233-063F-42B5-8137-9DF3F51BA10A}"><p15:sldGuideLst xmlns:p15="${NS.p15}"><p15:guide id="1" orient="horz" pos="99"/></p15:sldGuideLst></p:ext></p:extLst>` +
      `</p:presentation>`,
    "ppt/_rels/presentation.xml.rels": rels([
      ["rId1", "slideMaster", "slideMasters/slideMaster1.xml"],
      ["rId2", "slide", "slides/slide1.xml"],
      ["rId3", "slide", "slides/slide2.xml"],
      ["rId4", "theme", "theme/theme1.xml"],
      ["rId5", "viewProps", "viewProps.xml"],
    ]),
    "ppt/slideMasters/slideMaster1.xml":
      `<p:sldMaster ${declared}><p:cSld><p:spTree/></p:cSld>` +
      `<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst></p:sldMaster>`,
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": rels([
      ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"],
      ["rId3", "theme", "../theme/theme1.xml"],
    ]),
    "ppt/slideLayouts/slideLayout1.xml": layout("Title Slide"),
    "ppt/slideLayouts/_rels/slideLayout1.xml.rels": rels([
      ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
    ]),
    "ppt/slideLayouts/slideLayout2.xml": layout("Title Only"),
    "ppt/slideLayouts/_rels/slideLayout2.xml.rels": rels([
      ["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"],
    ]),
    "ppt/theme/theme1.xml": `<a:theme xmlns:a="${NS.a}" name="Fixture"><a:themeElements/></a:theme>`,
    "ppt/viewProps.xml": `<p:viewPr ${declared}><p:normalViewPr/><p:gridSpacing cx="72008" cy="72008"/></p:viewPr>`,
    "ppt/slides/slide1.xml": oldSlide,
    "ppt/slides/_rels/slide1.xml.rels": rels([
      ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["rId2", "notesSlide", "../notesSlides/notesSlide1.xml"],
    ]),
    "ppt/notesSlides/notesSlide1.xml": `<p:notes ${declared}><p:cSld><p:spTree/></p:cSld></p:notes>`,
    "ppt/notesSlides/_rels/notesSlide1.xml.rels": rels([["rId1", "slide", "../slides/slide1.xml"]]),
    "ppt/slides/slide2.xml": oldSlide,
    "ppt/slides/_rels/slide2.xml.rels": rels([
      ["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"],
      ["rId2", "chart", "../charts/chart1.xml"],
    ]),
    "ppt/charts/chart1.xml": `<c:chartSpace xmlns:c="${NS.c}"><c:chart><c:autoTitleDeleted val="${OLD}"/></c:chart></c:chartSpace>`,
    "ppt/charts/_rels/chart1.xml.rels": rels([
      ["rId1", "package", "../embeddings/Microsoft_Excel_Sheet1.xlsx"],
    ]),
    "ppt/embeddings/Microsoft_Excel_Sheet1.xlsx": OLD,
  };
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])),
  );
}

const made: string[] = [];
afterAll(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function workdir() {
  const dir = mkdtempSync(join(tmpdir(), "pptx-probe-"));
  made.push(dir);
  writeFileSync(join(dir, "template.pptx"), fixture());
  return dir;
}

function probe(dir: string, output: string, layoutName: string) {
  return Bun.spawnSync([
    process.execPath,
    join(root, "scripts", "pptx-probe.ts"),
    join(dir, "template.pptx"),
    join(dir, output),
    "--layout",
    layoutName,
  ]);
}

type Entries = Record<string, Uint8Array>;

const xml = (bytes: Uint8Array) =>
  new DOMParser().parseFromString(strFromU8(bytes), "application/xml").documentElement!;

function all(scope: Element, ns: string, name: string): Element[] {
  return Array.from(scope.getElementsByTagNameNS(ns, name));
}

function one(scope: Element, ns: string, name: string): Element {
  const [found] = all(scope, ns, name);
  if (!found) throw new Error(`no ${name}`);
  return found;
}

function entry(entries: Entries, part: string): Uint8Array {
  const found = entries[part.replace(/^\//, "")];
  if (!found) throw new Error(`missing ${part}`);
  return found;
}

function relsOf(entries: Entries, part: string) {
  const file = posix
    .join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`)
    .replace(/^\//, "");
  const data = entries[file];
  return (data ? all(xml(data), NS.rels, "Relationship") : []).map(node => ({
    id: node.getAttribute("Id")!,
    type: node.getAttribute("Type")!,
    target:
      node.getAttribute("TargetMode") === "External"
        ? node.getAttribute("Target")!
        : posix.join(posix.dirname(part), node.getAttribute("Target")!),
  }));
}

function target(entries: Entries, part: string, id: string): string {
  const found = relsOf(entries, part).find(rel => rel.id === id);
  if (!found) throw new Error(`${part} has no ${id}`);
  return found.target;
}

function contentTypes(entries: Entries) {
  const types = xml(entry(entries, "[Content_Types].xml"));
  const defaults = new Map(
    all(types, NS.types, "Default").map(n => [
      n.getAttribute("Extension")!,
      n.getAttribute("ContentType")!,
    ]),
  );
  const overrides = new Map(
    all(types, NS.types, "Override").map(n => [
      n.getAttribute("PartName")!,
      n.getAttribute("ContentType")!,
    ]),
  );
  return (part: string) => overrides.get(part) ?? defaults.get(posix.extname(part).slice(1));
}

function cellValues(sheet: Element, strings: string[], ref: string): string[] {
  const [, start, end] = ref.match(/^\w+!\$?([A-Z]+\$?\d+)(?::\$?([A-Z]+\$?\d+))?$/)!;
  const cells = new Map(
    all(sheet, NS.ss, "c").map(cell => {
      const value = one(cell, NS.ss, "v").textContent!;
      return [
        cell.getAttribute("r")!,
        cell.getAttribute("t") === "s" ? strings[Number(value)]! : value,
      ];
    }),
  );
  const parse = (address: string) => {
    const [, column, row] = address.replace(/\$/g, "").match(/^([A-Z]+)(\d+)$/)!;
    return { column: column!, row: Number(row) };
  };
  const from = parse(start!);
  const to = parse(end ?? start!);
  const values: string[] = [];
  for (let row = from.row; row <= to.row; row++)
    values.push(cells.get(`${from.column}${row}`) ?? "");
  return values;
}

describe("探路命令在底版上做出一页", () => {
  let entries: Entries;
  let slidePart: string;

  beforeAll(() => {
    const dir = workdir();
    const done = probe(dir, "out.pptx", "Title Only");
    expect(done.stderr.toString()).toBe("");
    expect(done.exitCode).toBe(0);
    entries = unzipSync(readFileSync(join(dir, "out.pptx")));
    const presentation = xml(entry(entries, "/ppt/presentation.xml"));
    const slideIds = all(presentation, NS.p, "sldId");
    expect(slideIds).toHaveLength(1);
    slidePart = target(entries, "/ppt/presentation.xml", slideIds[0]!.getAttributeNS(NS.r, "id")!);
  });

  test("底版原有的页、讲稿、图表、自定义放映和分节都删掉了", () => {
    for (const [name, data] of Object.entries(entries)) {
      expect(`${name}: ${strFromU8(data).includes(OLD)}`).toBe(`${name}: false`);
    }
    expect(Object.keys(entries).some(name => name.startsWith("ppt/notesSlides/"))).toBe(false);
  });

  test("新页用的是按名字找到的版式", () => {
    const [layoutRel] = relsOf(entries, slidePart).filter(rel => rel.type === `${REL}/slideLayout`);
    const name = one(xml(entry(entries, layoutRel!.target)), NS.p, "cSld").getAttribute("name");
    expect(name).toBe("Title Only");
  });

  test("每个部件都登记了类型，每条引用都指向包里有的部件", () => {
    const typeOf = contentTypes(entries);
    for (const name of Object.keys(entries)) {
      if (name === "[Content_Types].xml" || name.endsWith(".rels")) continue;
      expect(`/${name} ${typeOf(`/${name}`) !== undefined}`).toBe(`/${name} true`);
    }
    for (const name of Object.keys(entries).filter(name => name.endsWith(".rels"))) {
      const source = posix.join(
        "/",
        posix.dirname(posix.dirname(name)),
        posix.basename(name).slice(0, -".rels".length),
      );
      for (const rel of relsOf(entries, source)) {
        expect(`${source} -> ${rel.target} ${entries[rel.target.slice(1)] !== undefined}`).toBe(
          `${source} -> ${rel.target} true`,
        );
      }
    }
    expect(typeOf(slidePart)).toBe(`${TYPE}.presentationml.slide+xml`);
  });

  test("页上有一个带字的形状和一张三行三列的表", () => {
    const slide = xml(entry(entries, slidePart));
    const shapes = all(slide, NS.p, "sp");
    expect(shapes).toHaveLength(1);
    expect(
      all(shapes[0]!, NS.a, "t")
        .map(t => t.textContent)
        .join(""),
    ).not.toBe("");
    const table = one(slide, NS.a, "tbl");
    const rows = all(table, NS.a, "tr");
    expect(rows).toHaveLength(3);
    expect(rows.map(row => all(row, NS.a, "tc").length)).toEqual([3, 3, 3]);
    expect(all(table, NS.a, "gridCol")).toHaveLength(3);
  });

  test("柱状图带内嵌 Excel，Excel 里的格子和图里存的数一致", () => {
    const typeOf = contentTypes(entries);
    const slide = xml(entry(entries, slidePart));
    const chartPart = target(
      entries,
      slidePart,
      one(slide, NS.c, "chart").getAttributeNS(NS.r, "id")!,
    );
    expect(typeOf(chartPart)).toBe(`${TYPE}.drawingml.chart+xml`);
    const chart = xml(entry(entries, chartPart));
    expect(one(one(chart, NS.c, "barChart"), NS.c, "barDir").getAttribute("val")).toBe("col");

    const workbookPart = target(
      entries,
      chartPart,
      one(chart, NS.c, "externalData").getAttributeNS(NS.r, "id")!,
    );
    expect(typeOf(workbookPart)).toBe(`${TYPE}.spreadsheetml.sheet`);
    const book = unzipSync(entry(entries, workbookPart));
    const workbookMain = relsOf(book, "/").find(
      rel => rel.type === `${REL}/officeDocument`,
    )!.target;
    const sheetId = one(xml(entry(book, workbookMain)), NS.ss, "sheet").getAttributeNS(NS.r, "id")!;
    const sheet = xml(entry(book, target(book, workbookMain, sheetId)));
    const stringsPart = relsOf(book, workbookMain).find(
      rel => rel.type === `${REL}/sharedStrings`,
    )!.target;
    const strings = all(xml(entry(book, stringsPart)), NS.ss, "t").map(t => t.textContent!);

    const series = all(chart, NS.c, "ser");
    expect(series.length).toBeGreaterThan(0);
    for (const item of series) {
      const name = one(one(item, NS.c, "tx"), NS.c, "strRef");
      const categories = one(one(item, NS.c, "cat"), NS.c, "strRef");
      const numbers = one(one(item, NS.c, "val"), NS.c, "numRef");
      for (const ref of [name, categories, numbers]) {
        const cached = all(ref, NS.c, "v").map(v => v.textContent!);
        expect(cached.length).toBeGreaterThan(0);
        expect(cellValues(sheet, strings, one(ref, NS.c, "f").textContent!)).toEqual(cached);
      }
    }
  });

  test("参考线写进两处，换掉底版原有的，并且打开就显示", () => {
    const expected = String(Math.round((SLIDE_WIDTH_PT / 2) * 8));
    const presentation = xml(entry(entries, "/ppt/presentation.xml"));
    const guides = all(presentation, NS.p15, "guide");
    expect(guides.map(guide => [guide.getAttribute("orient"), guide.getAttribute("pos")])).toEqual([
      [null, expected],
    ]);
    const view = xml(entry(entries, "/ppt/viewProps.xml"));
    const common = one(view, NS.p, "cSldViewPr");
    expect(common.getAttribute("showGuides")).toBe("1");
    expect(all(common, NS.p, "guide").map(guide => guide.getAttribute("pos"))).toEqual([expected]);
  });
});

test("同样的底版跑两次，出的文件逐字节一样", () => {
  const dir = workdir();
  expect(probe(dir, "first.pptx", "Title Only").exitCode).toBe(0);
  expect(probe(dir, "second.pptx", "Title Only").exitCode).toBe(0);
  expect(readFileSync(join(dir, "second.pptx")).equals(readFileSync(join(dir, "first.pptx")))).toBe(
    true,
  );
});

test("版式名找不到时报错，并列出底版里有哪些版式", () => {
  const dir = workdir();
  const done = probe(dir, "out.pptx", "No Such Layout");
  expect(done.exitCode).toBe(1);
  expect(done.stderr.toString()).toContain("Title Slide");
  expect(done.stderr.toString()).toContain("Title Only");
});
