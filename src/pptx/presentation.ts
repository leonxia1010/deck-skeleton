import type { Document, Element } from "@xmldom/xmldom";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { append, dropBlankText, elements, EMU_PER_PT, find, findAll, getOrAdd, insertBefore, is, iter, make, remove, sub, type Tag, walk, xmlCompatible } from "./oxml.ts";
import { CONTENT_TYPE, NS, Package, type PartName, parseXml, REL } from "./package.ts";
import { formatG, ValueError } from "./python.ts";
import { ForgeError } from "./schema.ts";

export type Layout = Readonly<{ part: PartName; name: string }>;
export type Slide = Readonly<{ part: PartName; root: Element }>;

const DEFAULTS = join(import.meta.dir, "pptx-defaults");
export const DEFAULT_TEMPLATE = join(DEFAULTS, "default.pptx");
const DEFAULT_PARTS = ["notesMaster.xml", "notes.xml", "theme.xml"] as const;
export const DEFAULT_FILES = [DEFAULT_TEMPLATE, ...DEFAULT_PARTS.map(name => join(DEFAULTS, name))];

const MAIN_TYPES = [
  "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
  "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
];
const SLIDE_SIZE_RANGE = [914400, 51206400] as const;
const FIRST_SLIDE_ID = 256;
const SHAPE_TAGS: readonly Tag[] = ["p:sp", "p:grpSp", "p:graphicFrame", "p:cxnSp", "p:pic", "p:contentPart"];
const NOTES_PLACEHOLDER_NAMES: Readonly<Record<string, string>> = {
  sldImg: "Slide Image Placeholder",
  body: "Notes Placeholder",
  sldNum: "Slide Number Placeholder",
};
const TEXT_PLACEHOLDERS = new Set(["title", "ctrTitle", "subTitle", "body", "obj"]);
const NOT_XML_CHAR = /[^\t\n\r\u{20}-\u{d7ff}\u{e000}-\u{fffd}\u{10000}-\u{10ffff}]/u;
const DECLARE = `xmlns:a="${NS.a}" xmlns:p="${NS.p}" xmlns:r="${NS.r}"`;
const SLIDE_XML =
  `<p:sld ${DECLARE}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

function template(name: (typeof DEFAULT_PARTS)[number]): Document {
  const doc = parseXml(readFileSync(join(DEFAULTS, name), "utf8"));
  dropBlankText(doc.documentElement!);
  return doc;
}

function xmlText(value: string): string {
  if (NOT_XML_CHAR.test(value)) throw new ValueError("All strings must be XML compatible: Unicode or ASCII, no NULL bytes or control characters");
  return value;
}

function setText(element: Element, value: string): void {
  while (element.firstChild) element.removeChild(element.firstChild);
  if (value) element.appendChild(element.ownerDocument!.createTextNode(xmlText(value)));
}

function fragment(doc: Document, xml: string): Element {
  return doc.importNode(parseXml(xml).documentElement!, true);
}

function isShape(element: Element): boolean {
  return SHAPE_TAGS.some(tag => is(element, tag));
}

function rId(element: Element): string {
  return element.getAttributeNS(NS.r, "id") ?? "";
}

function escapeControls(text: string): string {
  return text.replace(/[\x00-\x08\x0b-\x1f]/g, char => `_x${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`);
}

function placeholder(shape: Element): Element | undefined {
  const first = elements(shape)[0];
  const properties = first && find(first, "p:nvPr");
  return properties && find(properties, "p:ph");
}

function setParagraphs(body: Element, text: string): void {
  findAll(body, "a:p").forEach(remove);
  for (const line of text.split("\n")) {
    const paragraph = sub(body, "a:p");
    line.split("\v").forEach((piece, index) => {
      if (index > 0) sub(paragraph, "a:br");
      if (piece) setText(sub(sub(paragraph, "a:r"), "a:t"), escapeControls(piece));
    });
  }
}

export class Presentation {
  readonly slides: Slide[] = [];

  private constructor(
    readonly pkg: Package,
    readonly part: PartName,
  ) {}

  static open(bytes: Uint8Array, path: string): Presentation {
    const pkg = Package.open(bytes);
    const part = pkg.related("/", REL.officeDocument)[0];
    if (part === undefined) throw new Error(`${path} has no main document part`);
    const type = pkg.contentType(part);
    if (!MAIN_TYPES.includes(type)) throw new ValueError(`file '${path}' is not a PowerPoint file, content type is '${type}'`);
    return new Presentation(pkg, part);
  }

  get root(): Element {
    return this.pkg.xml(this.part).documentElement!;
  }

  slideIdList(): Element {
    return getOrAdd(this.root, "p:sldIdLst", ["p:sldSz", "p:notesSz"]);
  }

  slideSize(): readonly [number, number] {
    const size = find(this.root, "p:sldSz");
    if (!size) throw new TypeError("unsupported operand type(s) for /: 'NoneType' and 'int'");
    return [Number(size.getAttribute("cx")), Number(size.getAttribute("cy"))];
  }

  setSlideSize(width: number, height: number): void {
    const size = getOrAdd(this.root, "p:sldSz", ["p:notesSz"]);
    for (const [name, side, value] of [["cx", "width", width], ["cy", "height", height]] as const) {
      if (value < SLIDE_SIZE_RANGE[0] || value > SLIDE_SIZE_RANGE[1]) {
        const [low, high] = SLIDE_SIZE_RANGE.map(emu => formatG(emu / EMU_PER_PT));
        throw new ForgeError(`slide ${side} ${formatG(value / EMU_PER_PT)}pt is outside the ${low}-${high}pt PowerPoint allows`);
      }
      size.setAttribute(name, String(value));
    }
  }

  layouts(): Layout[] {
    const masters = getOrAdd(this.root, "p:sldMasterIdLst", ["p:notesMasterIdLst", "p:handoutMasterIdLst", "p:sldIdLst", "p:sldSz", "p:notesSz"]);
    return findAll(masters, "p:sldMasterId").flatMap(entry => {
      const master = this.pkg.rel(this.part, rId(entry)).target as PartName;
      const list = find(this.pkg.xml(master).documentElement!, "p:sldLayoutIdLst");
      return (list ? findAll(list, "p:sldLayoutId") : []).map(item => {
        const part = this.pkg.rel(master, rId(item)).target as PartName;
        const data = find(this.pkg.xml(part).documentElement!, "p:cSld");
        return { part, name: data?.getAttribute("name") ?? "" };
      });
    });
  }

  addSlide(layout: Layout): Slide {
    const list = this.slideIdList();
    const part = `/ppt/slides/slide${findAll(list, "p:sldId").length + 1}.xml` as const;
    this.pkg.add(part, CONTENT_TYPE.slide, SLIDE_XML);
    this.pkg.relate(part, REL.slideLayout, layout.part);
    const id = this.pkg.relate(this.part, REL.slide, part);
    const used = findAll(list, "p:sldId").map(entry => Number(entry.getAttribute("id")));
    const entry = sub(list, "p:sldId", { id: Math.max(FIRST_SLIDE_ID - 1, ...used) + 1 });
    entry.setAttributeNS(NS.r, "r:id", id);
    const slide = { part, root: this.pkg.xml(part).documentElement! };
    this.slides.push(slide);
    return slide;
  }

  notes(slide: Slide): Element | undefined {
    const part = this.pkg.related(slide.part, REL.notesSlide)[0];
    return part && this.pkg.xml(part).documentElement!;
  }

  setNotes(slide: Slide, text: string): void {
    const notes = this.notes(slide) ?? this.addNotes(slide);
    const tree = find(find(notes, "p:cSld")!, "p:spTree")!;
    const body = elements(tree).find(shape => isShape(shape) && placeholder(shape)?.getAttribute("type") === "body");
    if (!body) throw new TypeError("'NoneType' object has no attribute 'text'");
    const txBody = find(body, "p:txBody") ?? insertBefore(body, fragment(notes.ownerDocument!, `<p:txBody ${DECLARE}><a:bodyPr/><a:p/></p:txBody>`), ["p:extLst"]);
    setParagraphs(txBody, text);
  }

  coreProperties(): Element {
    const found = this.pkg.related("/", REL.coreProperties);
    if (found.length > 1) throw new ValueError(`multiple relationships of type '${REL.coreProperties}' in collection`);
    if (found[0]) return this.pkg.xml(found[0]).documentElement!;
    const part: PartName = "/docProps/core.xml";
    this.pkg.add(part, CONTENT_TYPE.coreProperties, `<cp:coreProperties xmlns:cp="${NS.cp}" xmlns:dc="${NS.dc}" xmlns:dcterms="${NS.dcterms}"/>`);
    const root = this.pkg.xml(part).documentElement!;
    setCoreProperty(root, "dc:title", "PowerPoint Presentation");
    setCoreProperty(root, "cp:lastModifiedBy", "python-pptx");
    setCoreProperty(root, "cp:revision", "1");
    root.setAttributeNS(NS.xmlns, "xmlns:xsi", NS.xsi);
    setCoreProperty(root, "dcterms:modified", new Date().toISOString().replace(/\.\d+Z$/, "Z")).setAttributeNS(NS.xsi, "xsi:type", "dcterms:W3CDTF");
    this.pkg.relate("/", REL.coreProperties, part);
    return root;
  }

  save(): Uint8Array {
    return this.pkg.save();
  }

  private notesMaster(): PartName {
    const found = this.pkg.related(this.part, REL.notesMaster);
    if (found.length > 1) throw new ValueError(`multiple relationships of type '${REL.notesMaster}' in collection`);
    if (found[0]) return found[0];
    const master: PartName = "/ppt/notesMasters/notesMaster1.xml";
    this.pkg.add(master, CONTENT_TYPE.notesMaster, template("notesMaster.xml"));
    const theme = this.pkg.nextPartname(number => `/ppt/theme/theme${number}.xml`);
    this.pkg.add(theme, CONTENT_TYPE.theme, template("theme.xml"));
    this.pkg.relate(master, REL.theme, theme);
    this.pkg.relate(this.part, REL.notesMaster, master);
    return master;
  }

  private addNotes(slide: Slide): Element {
    const master = this.notesMaster();
    const part = this.pkg.nextPartname(number => `/ppt/notesSlides/notesSlide${number}.xml`);
    this.pkg.add(part, CONTENT_TYPE.notesSlide, template("notes.xml"));
    this.pkg.relate(part, REL.notesMaster, master);
    this.pkg.relate(part, REL.slide, slide.part);
    const notes = this.pkg.xml(part).documentElement!;
    const masterTree = find(find(this.pkg.xml(master).documentElement!, "p:cSld")!, "p:spTree")!;
    for (const shape of elements(masterTree)) {
      const ph = isShape(shape) ? placeholder(shape) : undefined;
      if (ph && Object.hasOwn(NOTES_PLACEHOLDER_NAMES, ph.getAttribute("type") ?? "obj")) clonePlaceholder(notes, ph);
    }
    this.pkg.relate(slide.part, REL.notesSlide, part);
    return notes;
  }
}

export const COORDINATE = [-27273042329600n, 27273042316900n] as const;
export const POSITIVE_COORDINATE = [0n, 27273042316900n] as const;
const TABLE_URI = "http://schemas.openxmlformats.org/drawingml/2006/table";
const CHART_URI = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const DEFAULT_TABLE_STYLE = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";
const SHAPE_STYLE = (line: number, fill: number, effect: number, font: string) =>
  `<p:style><a:lnRef idx="${line}"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="${fill}"><a:schemeClr val="accent1"/></a:fillRef>` +
  `<a:effectRef idx="${effect}"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="${font}"/></a:fontRef></p:style>`;

type Box = readonly [x: number, y: number, cx: number, cy: number];

function int(value: number | bigint): string {
  return BigInt(value).toString();
}

function nextShapeId(tree: Element): number {
  return Math.max(0, ...allIds(tree.ownerDocument!.documentElement!)) + 1;
}

function firstFreeId(tree: Element): number {
  const used = new Set(allIds(tree.ownerDocument!.documentElement!));
  let id = 1;
  while (used.has(id)) id += 1;
  return id;
}

function frame(shape: Element): Element | undefined {
  if (is(shape, "p:graphicFrame")) return find(shape, "p:xfrm");
  const properties = find(shape, "p:spPr") ?? find(shape, "p:grpSpPr");
  return properties && find(properties, "a:xfrm");
}

export function inRange(value: bigint, [low, high]: readonly [bigint, bigint]): string {
  if (value < low || value > high) throw new ValueError(`value must be in range ${low} to ${high} inclusive, got ${value}`);
  return value.toString();
}

function setPoint(transform: Element, tag: Tag, names: readonly [string, string], values: readonly [bigint, bigint], range: readonly [bigint, bigint]): void {
  const point = find(transform, tag)!;
  names.forEach((name, index) => point.setAttribute(name, inRange(values[index]!, range)));
}

function recalculateExtents(group: Element): void {
  if (!is(group, "p:grpSp")) return;
  const frames = elements(group).filter(isShape).flatMap(shape => frame(shape) ?? []);
  const read = (transform: Element, tag: Tag, name: string) => BigInt(find(transform, tag)!.getAttribute(name)!);
  const lefts = frames.map(transform => read(transform, "a:off", "x"));
  const tops = frames.map(transform => read(transform, "a:off", "y"));
  const rights = frames.map((transform, index) => lefts[index]! + read(transform, "a:ext", "cx"));
  const bottoms = frames.map((transform, index) => tops[index]! + read(transform, "a:ext", "cy"));
  const least = (values: bigint[]) => values.reduce((a, b) => (b < a ? b : a), values[0] ?? 0n);
  const most = (values: bigint[]) => values.reduce((a, b) => (b > a ? b : a), values[0] ?? 0n);
  const x = least(lefts);
  const y = least(tops);
  const transform = find(find(group, "p:grpSpPr")!, "a:xfrm")!;
  for (const [tag, name, value] of [["a:chOff", "x", x], ["a:off", "x", x], ["a:chOff", "y", y], ["a:off", "y", y]] as const) setPoint(transform, tag, [name, name], [value, value], COORDINATE);
  const cx = most(rights) - x;
  const cy = most(bottoms) - y;
  for (const [tag, name, value] of [["a:chExt", "cx", cx], ["a:ext", "cx", cx], ["a:chExt", "cy", cy], ["a:ext", "cy", cy]] as const) setPoint(transform, tag, [name, name], [value, value], POSITIVE_COORDINATE);
  recalculateExtents(group.parentNode as Element);
}

function addShapeXml(tree: Element, xml: string): Element {
  const shape = insertBefore(tree, fragment(tree.ownerDocument!, xml), ["p:extLst"]);
  recalculateExtents(tree);
  return shape;
}

export function addTextbox(tree: Element, [x, y, cx, cy]: Box): Element {
  const id = nextShapeId(tree);
  return addShapeXml(
    tree,
    `<p:sp ${DECLARE}><p:nvSpPr><p:cNvPr id="${id}" name="TextBox ${id - 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="${int(x)}" y="${int(y)}"/><a:ext cx="${int(cx)}" cy="${int(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
      `<p:txBody><a:bodyPr wrap="none"><a:spAutoFit/></a:bodyPr><a:lstStyle/><a:p/></p:txBody></p:sp>`,
  );
}

export function addRectangle(tree: Element, [x, y, cx, cy]: Box): Element {
  const id = nextShapeId(tree);
  return addShapeXml(
    tree,
    `<p:sp ${DECLARE}><p:nvSpPr><p:cNvPr id="${id}" name="Rectangle ${id - 1}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr><a:xfrm><a:off x="${int(x)}" y="${int(y)}"/><a:ext cx="${int(cx)}" cy="${int(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
      `${SHAPE_STYLE(1, 3, 2, "lt1")}<p:txBody><a:bodyPr rtlCol="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/></a:p></p:txBody></p:sp>`,
  );
}

export function addConnector(tree: Element, beginX: number, beginY: number, endX: number, endY: number): Element {
  const id = nextShapeId(tree);
  const flip = (beginX > endX ? ' flipH="1"' : "") + (beginY > endY ? ' flipV="1"' : "");
  const [x, y] = [Math.min(beginX, endX), Math.min(beginY, endY)];
  const [cx, cy] = [BigInt(endX) - BigInt(beginX), BigInt(endY) - BigInt(beginY)].map(value => (value < 0n ? -value : value));
  return addShapeXml(
    tree,
    `<p:cxnSp ${DECLARE}><p:nvCxnSpPr><p:cNvPr id="${id}" name="Connector ${id - 1}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
      `<p:spPr><a:xfrm${flip}><a:off x="${int(x)}" y="${int(y)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom></p:spPr>` +
      `${SHAPE_STYLE(2, 0, 1, "tx1")}</p:cxnSp>`,
  );
}

function floorDiv(value: bigint, divisor: bigint): bigint {
  const quotient = value / divisor;
  return quotient * divisor !== value && value < 0n !== divisor < 0n ? quotient - 1n : quotient;
}

function graphicFrame(id: number, name: string, [x, y, cx, cy]: Box, uri: string, content: string): string {
  return (
    `<p:graphicFrame ${DECLARE}><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
    `<p:xfrm><a:off x="${int(x)}" y="${int(y)}"/><a:ext cx="${int(cx)}" cy="${int(cy)}"/></p:xfrm><a:graphic><a:graphicData uri="${uri}">${content}</a:graphicData></a:graphic></p:graphicFrame>`
  );
}

export function addTable(tree: Element, rows: number, columns: number, box: Box): Element {
  const id = nextShapeId(tree);
  const [width, height] = [BigInt(box[2]), BigInt(box[3])];
  const [rowCount, columnCount] = [BigInt(rows), BigInt(columns)];
  const columnWidth = floorDiv(width, columnCount);
  const rowHeight = floorDiv(height, rowCount);
  const gridColumns = Array.from({ length: columns }, (_, index) => {
    const w = index === columns - 1 ? width - (columnCount - 1n) * columnWidth : columnWidth;
    return `<a:gridCol w="${inRange(w, COORDINATE)}"/>`;
  });
  const cell = "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>";
  const tableRows = Array.from({ length: rows }, (_, index) => {
    const h = index === rows - 1 ? height - (rowCount - 1n) * rowHeight : rowHeight;
    return `<a:tr h="${inRange(h, COORDINATE)}">${cell.repeat(columns)}</a:tr>`;
  });
  const table = `<a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>${DEFAULT_TABLE_STYLE}</a:tableStyleId></a:tblPr><a:tblGrid>${gridColumns.join("")}</a:tblGrid>${tableRows.join("")}</a:tbl>`;
  return insertBefore(tree, fragment(tree.ownerDocument!, graphicFrame(id, `Table ${id - 1}`, box, TABLE_URI, table)), ["p:extLst"]);
}

export function addChartFrame(tree: Element, relationshipId: string, box: Box): Element {
  const id = nextShapeId(tree);
  const chart = `<c:chart xmlns:c="${NS.c}" r:id="${relationshipId}"/>`;
  const frame = append(tree, fragment(tree.ownerDocument!, graphicFrame(id, `Chart ${id - 1}`, box, CHART_URI, chart)));
  recalculateExtents(tree);
  return frame;
}

export function addPicture(tree: Element, relationshipId: string, description: string, box: Box): Element {
  const id = nextShapeId(tree);
  const [x, y, cx, cy] = box;
  const picture = fragment(
    tree.ownerDocument!,
    `<p:pic ${DECLARE}><p:nvPicPr><p:cNvPr id="${id}" name="Picture ${id - 1}" descr=""/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
      `<p:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
      `<p:spPr><a:xfrm><a:off x="${int(x)}" y="${int(y)}"/><a:ext cx="${int(cx)}" cy="${int(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
  );
  if (description.includes('"') || NOT_XML_CHAR.test(description)) throw new Error(`the picture template cannot hold the file name ${description}`);
  find(find(picture, "p:nvPicPr")!, "p:cNvPr")!.setAttribute("descr", description);
  insertBefore(tree, picture, ["p:extLst"]);
  recalculateExtents(tree);
  return picture;
}

export function addGroupShape(tree: Element): Element {
  const id = firstFreeId(tree);
  return insertBefore(
    tree,
    fragment(
      tree.ownerDocument!,
      `<p:grpSp ${DECLARE}><p:nvGrpSpPr><p:cNvPr id="${id}" name="Group ${id - 1}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
        `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:grpSp>`,
    ),
    ["p:extLst"],
  );
}

export function setGroupFrame(group: Element, [x, y, cx, cy]: Box): void {
  const transform = find(find(group, "p:grpSpPr")!, "a:xfrm")!;
  setPoint(transform, "a:off", ["x", "y"], [BigInt(x), BigInt(y)], COORDINATE);
  setPoint(transform, "a:chOff", ["x", "y"], [0n, 0n], COORDINATE);
  for (const tag of ["a:ext", "a:chExt"] as const) setPoint(transform, tag, ["cx", "cy"], [BigInt(cx), BigInt(cy)], POSITIVE_COORDINATE);
}

export function setShapeName(shape: Element, name: string): void {
  find(elements(shape)[0]!, "p:cNvPr")!.setAttribute("name", xmlCompatible(name));
}

export function setCoreProperty(root: Element, tag: Tag, value: string): Element {
  if ([...value].length > 255) throw new ForgeError(`the document ${tag.split(":")[1]} is ${[...value].length} characters long; PowerPoint allows 255`);
  const element = getOrAdd(root, tag);
  setText(element, value);
  return element;
}

function clonePlaceholder(notes: Element, ph: Element): void {
  const type = ph.getAttribute("type") ?? "obj";
  const orient = ph.getAttribute("orient") ?? "horz";
  const size = ph.getAttribute("sz") ?? "full";
  const index = Number(ph.getAttribute("idx") ?? 0);
  const id = Math.max(0, ...allIds(notes)) + 1;
  const base = `${orient === "vert" ? "Vertical " : ""}${NOTES_PLACEHOLDER_NAMES[type]}`;
  const names = new Set([...iter(notes, ["p:cNvPr"])].map(node => node.getAttribute("name")));
  let number = id - 1;
  while (names.has(`${base} ${number}`)) number += 1;
  const doc = notes.ownerDocument!;
  const shape = fragment(doc, `<p:sp ${DECLARE}><p:nvSpPr><p:cNvPr id="${id}" name=""/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>`);
  find(find(shape, "p:nvSpPr")!, "p:cNvPr")!.setAttribute("name", `${base} ${number}`);
  const attrs = [["type", type, "obj"], ["idx", String(index), "0"], ["orient", orient, "horz"], ["sz", size, "full"]] as const;
  const added = sub(find(find(shape, "p:nvSpPr")!, "p:nvPr")!, "p:ph");
  for (const [name, value, fallback] of attrs) if (value !== fallback) added.setAttribute(name, value);
  if (TEXT_PLACEHOLDERS.has(type)) append(shape, fragment(doc, `<p:txBody ${DECLARE}><a:bodyPr/><a:lstStyle/><a:p/></p:txBody>`));
  insertBefore(find(find(notes, "p:cSld")!, "p:spTree")!, shape, ["p:extLst"]);
}

function allIds(root: Element): number[] {
  return [...walk(root)].map(element => element.getAttribute("id")).flatMap(id => (id !== null && /^\d+$/.test(id) ? [Number(id)] : []));
}
