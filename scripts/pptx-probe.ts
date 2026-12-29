import type { Document, Element } from "@xmldom/xmldom";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  CONTENT_TYPE,
  NS,
  Package,
  REL,
  child,
  children,
  escapeXml,
  make,
  sub,
  type PartName,
} from "../src/pptx/package.ts";

const EMU_PER_PT = 12700;
const GUIDE_UNITS_PER_PT = 8;
const GUIDE_COLOR = "A4A3A4";
const GUIDES_EXT_URI = "{EFAFB233-063F-42B5-8137-9DF3F51BA10A}";
const SECTIONS_EXT_URI = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}";
const FIRST_SLIDE_ID = 256;
const FIRST_AXIS_ID = 100001;
const SHEET = "Sheet1";
const TABLE_URI = "http://schemas.openxmlformats.org/drawingml/2006/table";

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ChartData {
  categories: string[];
  series: { name: string; values: number[] }[];
}

const emu = (points: number) => Math.round(points * EMU_PER_PT);

function presentationPart(pkg: Package): PartName {
  const [part] = pkg.related("/", REL.officeDocument);
  if (!part) throw new Error("the package has no main document");
  return part;
}

function dropSlides(pkg: Package, pres: PartName): void {
  const root = pkg.xml(pres).documentElement!;
  const list = child(root, NS.p, "sldIdLst");
  for (const slideId of list ? children(list, NS.p, "sldId") : []) {
    pkg.unrelate(pres, slideId.getAttributeNS(NS.r, "id") ?? "");
    list!.removeChild(slideId);
  }
  for (const shows of children(root, NS.p, "custShowLst")) root.removeChild(shows);
  const extensions = child(root, NS.p, "extLst");
  for (const ext of extensions ? children(extensions, NS.p, "ext") : []) {
    if (ext.getAttribute("uri") === SECTIONS_EXT_URI) extensions!.removeChild(ext);
  }
  pkg.prune();
}

function layouts(pkg: Package, pres: PartName): Map<string, PartName> {
  const found = new Map<string, PartName>();
  const masterIds = child(pkg.xml(pres).documentElement!, NS.p, "sldMasterIdLst");
  for (const masterId of masterIds ? children(masterIds, NS.p, "sldMasterId") : []) {
    const master = pkg.rel(pres, masterId.getAttributeNS(NS.r, "id") ?? "").target as PartName;
    const layoutIds = child(pkg.xml(master).documentElement!, NS.p, "sldLayoutIdLst");
    for (const layoutId of layoutIds ? children(layoutIds, NS.p, "sldLayoutId") : []) {
      const layout = pkg.rel(master, layoutId.getAttributeNS(NS.r, "id") ?? "").target as PartName;
      const name =
        child(pkg.xml(layout).documentElement!, NS.p, "cSld")?.getAttribute("name") ?? "";
      if (!found.has(name)) found.set(name, layout);
    }
  }
  return found;
}

function slideIdList(doc: Document): Element {
  const root = doc.documentElement!;
  const existing = child(root, NS.p, "sldIdLst");
  if (existing) return existing;
  const list = make(doc, NS.p, "p:sldIdLst");
  const before = ["sldMasterIdLst", "notesMasterIdLst", "handoutMasterIdLst"]
    .flatMap(name => children(root, NS.p, name))
    .at(-1);
  root.insertBefore(list, before ? before.nextSibling : root.firstChild);
  return list;
}

function addSlide(
  pkg: Package,
  pres: PartName,
  layout: PartName,
  shapes: (slide: PartName) => string,
): PartName {
  const slide = pkg.nextPartname(number => `/ppt/slides/slide${number}.xml`);
  pkg.add(
    slide,
    CONTENT_TYPE.slide,
    `<p:sld xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"><p:cSld><p:spTree>` +
      `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>` +
      `${shapes(slide)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
  );
  pkg.relate(slide, REL.slideLayout, layout);
  const doc = pkg.xml(pres);
  const list = slideIdList(doc);
  const ids = children(list, NS.p, "sldId").map(node => Number(node.getAttribute("id")));
  const slideId = sub(list, NS.p, "p:sldId", { id: Math.max(FIRST_SLIDE_ID - 1, ...ids) + 1 });
  slideId.setAttributeNS(NS.r, "r:id", pkg.relate(pres, REL.slide, slide));
  return slide;
}

function xfrm(tag: "p" | "a", box: Box): string {
  return (
    `<${tag}:xfrm><a:off x="${emu(box.x)}" y="${emu(box.y)}"/>` +
    `<a:ext cx="${emu(box.width)}" cy="${emu(box.height)}"/></${tag}:xfrm>`
  );
}

function run(text: string, size: number, color: string): string {
  return (
    `<a:r><a:rPr lang="zh-CN" altLang="en-US" sz="${size * 100}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr>` +
    `<a:t>${escapeXml(text)}</a:t></a:r>`
  );
}

function shape(id: number, box: Box, text: string): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>${xfrm("a", box)}<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>` +
    `<a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>` +
    `<p:txBody><a:bodyPr wrap="square" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/>${run(text, 20, "FFFFFF")}</a:p></p:txBody></p:sp>`
  );
}

function frame(id: number, kind: string, box: Box, uri: string, body: string): string {
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${kind} ${id}"/>` +
    `<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
    `${xfrm("p", box)}<a:graphic><a:graphicData uri="${uri}">${body}</a:graphicData></a:graphic></p:graphicFrame>`
  );
}

function table(id: number, box: Box, rows: string[][]): string {
  const columns = Math.max(...rows.map(row => row.length));
  const border = (side: string) =>
    `<a:${side} w="12700"><a:solidFill><a:srgbClr val="7F7F7F"/></a:solidFill></a:${side}>`;
  const cell = (text: string, header: boolean) =>
    `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p>${run(text, 14, header ? "FFFFFF" : "262626")}</a:p></a:txBody>` +
    `<a:tcPr anchor="ctr">${["lnL", "lnR", "lnT", "lnB"].map(border).join("")}` +
    `<a:solidFill><a:srgbClr val="${header ? "1F4E79" : "F2F2F2"}"/></a:solidFill></a:tcPr></a:tc>`;
  const grid = `<a:gridCol w="${emu(box.width / columns)}"/>`.repeat(columns);
  const body = rows
    .map((row, index) => {
      const cells = Array.from({ length: columns }, (_, column) =>
        cell(row[column] ?? "", index === 0),
      );
      return `<a:tr h="${emu(box.height / rows.length)}">${cells.join("")}</a:tr>`;
    })
    .join("");
  return frame(
    id,
    "Table",
    box,
    TABLE_URI,
    `<a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${grid}</a:tblGrid>${body}</a:tbl>`,
  );
}

function column(index: number): string {
  let name = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  }
  return name;
}

function workbook(data: ChartData): Uint8Array {
  const strings = [...data.categories, ...data.series.map(series => series.name)];
  const shared = (text: string) => strings.indexOf(text);
  const header = data.series
    .map((series, index) => `<c r="${column(index + 1)}1" t="s"><v>${shared(series.name)}</v></c>`)
    .join("");
  const rows = data.categories.map((category, row) => {
    const values = data.series
      .map(
        (series, index) => `<c r="${column(index + 1)}${row + 2}"><v>${series.values[row]}</v></c>`,
      )
      .join("");
    return `<row r="${row + 2}"><c r="A${row + 2}" t="s"><v>${shared(category)}</v></c>${values}</row>`;
  });
  const lastCell = `${column(data.series.length)}${data.categories.length + 1}`;
  const book = Package.create();
  book.add(
    "/xl/workbook.xml",
    CONTENT_TYPE.workbook,
    `<workbook xmlns="${NS.ss}" xmlns:r="${NS.r}"><sheets><sheet name="${SHEET}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  book.add(
    "/xl/worksheets/sheet1.xml",
    CONTENT_TYPE.worksheet,
    `<worksheet xmlns="${NS.ss}"><dimension ref="A1:${lastCell}"/><sheetData><row r="1">${header}</row>${rows.join("")}</sheetData></worksheet>`,
  );
  book.add(
    "/xl/styles.xml",
    CONTENT_TYPE.styles,
    `<styleSheet xmlns="${NS.ss}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
      `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  );
  book.add(
    "/xl/sharedStrings.xml",
    CONTENT_TYPE.sharedStrings,
    `<sst xmlns="${NS.ss}" count="${strings.length}" uniqueCount="${strings.length}">` +
      `${strings.map(text => `<si><t>${escapeXml(text)}</t></si>`).join("")}</sst>`,
  );
  book.relate("/", REL.officeDocument, "/xl/workbook.xml");
  book.relate("/xl/workbook.xml", REL.worksheet, "/xl/worksheets/sheet1.xml");
  book.relate("/xl/workbook.xml", REL.styles, "/xl/styles.xml");
  book.relate("/xl/workbook.xml", REL.sharedStrings, "/xl/sharedStrings.xml");
  return book.save();
}

function chartXml(data: ChartData, workbookRel: string): string {
  const count = data.categories.length;
  const points = (values: (string | number)[]) =>
    `<c:ptCount val="${values.length}"/>` +
    values
      .map((value, index) => `<c:pt idx="${index}"><c:v>${escapeXml(String(value))}</c:v></c:pt>`)
      .join("");
  const categories = `${SHEET}!$A$2:$A$${count + 1}`;
  const series = data.series
    .map((item, index) => {
      const letter = column(index + 1);
      return (
        `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>` +
        `<c:tx><c:strRef><c:f>${SHEET}!$${letter}$1</c:f><c:strCache>${points([item.name])}</c:strCache></c:strRef></c:tx>` +
        `<c:invertIfNegative val="0"/>` +
        `<c:cat><c:strRef><c:f>${categories}</c:f><c:strCache>${points(data.categories)}</c:strCache></c:strRef></c:cat>` +
        `<c:val><c:numRef><c:f>${SHEET}!$${letter}$2:$${letter}$${count + 1}</c:f>` +
        `<c:numCache><c:formatCode>General</c:formatCode>${points(item.values)}</c:numCache></c:numRef></c:val></c:ser>`
      );
    })
    .join("");
  const [categoryAxis, valueAxis] = [FIRST_AXIS_ID, FIRST_AXIS_ID + 1];
  return (
    `<c:chartSpace xmlns:c="${NS.c}" xmlns:a="${NS.a}" xmlns:r="${NS.r}"><c:date1904 val="0"/><c:roundedCorners val="0"/>` +
    `<c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>` +
    `<c:varyColors val="0"/>${series}<c:gapWidth val="80"/><c:axId val="${categoryAxis}"/><c:axId val="${valueAxis}"/></c:barChart>` +
    `<c:catAx><c:axId val="${categoryAxis}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>` +
    `<c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/>` +
    `<c:tickLblPos val="nextTo"/><c:crossAx val="${valueAxis}"/><c:crosses val="autoZero"/><c:auto val="1"/>` +
    `<c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
    `<c:valAx><c:axId val="${valueAxis}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>` +
    `<c:axPos val="l"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/>` +
    `<c:tickLblPos val="nextTo"/><c:crossAx val="${categoryAxis}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>` +
    `</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>` +
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200"/></a:pPr><a:endParaRPr lang="zh-CN"/></a:p></c:txPr>` +
    `<c:externalData r:id="${workbookRel}"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`
  );
}

function addChart(pkg: Package, slide: PartName, id: number, box: Box, data: ChartData): string {
  const chart = pkg.nextPartname(number => `/ppt/charts/chart${number}.xml`);
  const embedding = pkg.nextPartname(
    number => `/ppt/embeddings/Microsoft_Excel_Sheet${number}.xlsx`,
  );
  pkg.add(embedding, CONTENT_TYPE.xlsx, workbook(data));
  pkg.add(chart, CONTENT_TYPE.chart, chartXml(data, pkg.relate(chart, REL.package, embedding)));
  const body = `<c:chart xmlns:c="${NS.c}" r:id="${pkg.relate(slide, REL.chart, chart)}"/>`;
  return frame(id, "Chart", box, NS.c, body);
}

function guideList(doc: Document): Element {
  const root = doc.documentElement!;
  const extensions = child(root, NS.p, "extLst") ?? sub(root, NS.p, "p:extLst");
  for (const ext of children(extensions, NS.p, "ext")) {
    const list =
      ext.getAttribute("uri") === GUIDES_EXT_URI ? child(ext, NS.p15, "sldGuideLst") : undefined;
    if (list) return list;
  }
  return sub(sub(extensions, NS.p, "p:ext", { uri: GUIDES_EXT_URI }), NS.p15, "p15:sldGuideLst");
}

function slideView(doc: Document): Element {
  const root = doc.documentElement!;
  const existing = child(root, NS.p, "slideViewPr");
  const common = existing && child(existing, NS.p, "cSldViewPr");
  if (common) return common;
  const view = make(doc, NS.p, "p:slideViewPr");
  const normal = child(root, NS.p, "normalViewPr");
  root.insertBefore(view, normal ? normal.nextSibling : root.firstChild);
  const made = sub(view, NS.p, "p:cSldViewPr");
  const viewProps = sub(made, NS.p, "p:cViewPr");
  const scale = sub(viewProps, NS.p, "p:scale");
  sub(scale, NS.a, "a:sx", { n: 100, d: 100 });
  sub(scale, NS.a, "a:sy", { n: 100, d: 100 });
  sub(viewProps, NS.p, "p:origin", { x: 0, y: 0 });
  return made;
}

function clear(element: Element): void {
  while (element.firstChild) element.removeChild(element.firstChild);
}

function writeGuides(
  pkg: Package,
  pres: PartName,
  guides: { horizontal: boolean; pos: number }[],
): void {
  const positions = guides.map(({ horizontal, pos }) => ({
    pos: Math.round(pos * GUIDE_UNITS_PER_PT),
    ...(horizontal ? { orient: "horz" } : {}),
  }));
  const list = guideList(pkg.xml(pres));
  clear(list);
  positions.forEach((position, index) => {
    const guide = sub(list, NS.p15, "p15:guide", { id: index + 1, ...position, userDrawn: 1 });
    sub(sub(guide, NS.p15, "p15:clr"), NS.a, "a:srgbClr", { val: GUIDE_COLOR });
  });

  const [viewPart] = pkg.related(pres, REL.viewProps);
  if (!viewPart) throw new Error("the template has no view properties part");
  const view = pkg.xml(viewPart);
  const common = slideView(view);
  common.setAttribute("showGuides", "1");
  let viewList = child(common, NS.p, "guideLst");
  if (!viewList) {
    viewList = make(view, NS.p, "p:guideLst");
    common.insertBefore(viewList, child(common, NS.p, "cViewPr")?.nextSibling ?? null);
  }
  clear(viewList);
  for (const position of positions) sub(viewList, NS.p, "p:guide", position);
}

function slideSize(pkg: Package, pres: PartName): { width: number; height: number } {
  const size = child(pkg.xml(pres).documentElement!, NS.p, "sldSz");
  return {
    width: Number(size?.getAttribute("cx")) / EMU_PER_PT,
    height: Number(size?.getAttribute("cy")) / EMU_PER_PT,
  };
}

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: { layout: { type: "string" } },
  allowPositionals: true,
});
const [input, output] = positionals;
if (!input || !output || !values.layout) {
  console.error("用法：bun scripts/pptx-probe.ts <底版.pptx> <输出.pptx> --layout <版式名>");
  process.exit(2);
}

const pkg = Package.open(readFileSync(input));
const pres = presentationPart(pkg);
dropSlides(pkg, pres);
const available = layouts(pkg, pres);
const layout = available.get(values.layout);
if (!layout) {
  console.error(`底版里没有叫「${values.layout}」的版式。有：${[...available.keys()].join("、")}`);
  process.exit(1);
}

const { width, height } = slideSize(pkg, pres);
const margin = width / 16;
const half = (width - margin * 3) / 2;
const top = height * 0.25;
addSlide(
  pkg,
  pres,
  layout,
  slide =>
    shape(2, { x: margin, y: top, width: half, height: height * 0.1 }, "探路：形状") +
    table(3, { x: margin, y: top + height * 0.15, width: half, height: height * 0.3 }, [
      ["项目", "数量", "说明"],
      ["甲", "3", "第一行"],
      ["乙", "5", "第二行"],
    ]) +
    addChart(
      pkg,
      slide,
      4,
      { x: margin * 2 + half, y: top, width: half, height: height * 0.55 },
      {
        categories: ["一季度", "二季度", "三季度", "四季度"],
        series: [
          { name: "今年", values: [12, 18, 15, 22] },
          { name: "去年", values: [9, 14, 13, 17] },
        ],
      },
    ),
);
writeGuides(pkg, pres, [{ horizontal: false, pos: width / 2 }]);
writeFileSync(output, pkg.save());
console.log(`写好了 ${output}：1 页，版式「${values.layout}」`);
