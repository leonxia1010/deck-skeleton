import type { Document, Element } from "@xmldom/xmldom";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { elements, find, findAll, insertBefore, is, iter, make, remove, sub, type Tag, walk } from "./oxml.ts";
import { CONTENT_TYPE, NS, Package, type PartName, parseXml, REL } from "./package.ts";
import { ValueError } from "./python.ts";

export type Layout = Readonly<{ part: PartName; name: string }>;
export type Slide = Readonly<{ part: PartName; root: Element }>;

const TEMPLATES = join(import.meta.dir, "templates");
export const DEFAULT_TEMPLATE = join(TEMPLATES, "default.pptx");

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

function template(name: string): string {
  return readFileSync(join(TEMPLATES, name), "utf8");
}

function xmlText(value: string): string {
  if (NOT_XML_CHAR.test(value)) throw new ValueError("All strings must be XML compatible: Unicode or ASCII, no NULL bytes or control characters");
  return value;
}

function setText(element: Element, value: string): void {
  while (element.firstChild) element.removeChild(element.firstChild);
  if (value) element.appendChild(element.ownerDocument!.createTextNode(xmlText(value)));
}

function getOrAdd(parent: Element, tag: Tag, successors: readonly Tag[] = []): Element {
  return find(parent, tag) ?? insertBefore(parent, make(parent.ownerDocument!, tag), successors);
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
    for (const [name, value] of [["cx", width], ["cy", height]] as const) {
      if (value < SLIDE_SIZE_RANGE[0] || value > SLIDE_SIZE_RANGE[1]) {
        throw new ValueError(`value must be in range(914400, 51206400) (1-56 inches), got ${value}`);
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

export function setCoreProperty(root: Element, tag: Tag, value: string): Element {
  if ([...value].length > 255) throw new ValueError(`exceeded 255 char limit for property, got:\n\n'${value}'`);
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
  if (TEXT_PLACEHOLDERS.has(type)) shape.appendChild(fragment(doc, `<p:txBody ${DECLARE}><a:bodyPr/><a:lstStyle/><a:p/></p:txBody>`));
  insertBefore(find(find(notes, "p:cSld")!, "p:spTree")!, shape, ["p:extLst"]);
}

function allIds(root: Element): number[] {
  return [...walk(root)].map(element => element.getAttribute("id")).flatMap(id => (id !== null && /^\d+$/.test(id) ? [Number(id)] : []));
}
