import {
  DOMParser,
  XMLSerializer,
  onErrorStopParsing,
  type Document,
  type Element,
} from "@xmldom/xmldom";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { posix } from "node:path";
import { xmlCompatible } from "./oxml.ts";

export const NS = {
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  c: "http://schemas.openxmlformats.org/drawingml/2006/chart",
  p14: "http://schemas.microsoft.com/office/powerpoint/2010/main",
  p15: "http://schemas.microsoft.com/office/powerpoint/2012/main",
  p159: "http://schemas.microsoft.com/office/powerpoint/2015/09/main",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  ss: "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  rels: "http://schemas.openxmlformats.org/package/2006/relationships",
  types: "http://schemas.openxmlformats.org/package/2006/content-types",
  cp: "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
  dc: "http://purl.org/dc/elements/1.1/",
  xmlns: "http://www.w3.org/2000/xmlns/",
} as const;

const OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export const REL = {
  officeDocument: `${OFFICE_REL}/officeDocument`,
  slide: `${OFFICE_REL}/slide`,
  slideLayout: `${OFFICE_REL}/slideLayout`,
  slideMaster: `${OFFICE_REL}/slideMaster`,
  viewProps: `${OFFICE_REL}/viewProps`,
  tableStyles: `${OFFICE_REL}/tableStyles`,
  theme: `${OFFICE_REL}/theme`,
  themeOverride: `${OFFICE_REL}/themeOverride`,
  vmlDrawing: `${OFFICE_REL}/vmlDrawing`,
  vbaProject: "http://schemas.microsoft.com/office/2006/relationships/vbaProject",
  notesMaster: `${OFFICE_REL}/notesMaster`,
  notesSlide: `${OFFICE_REL}/notesSlide`,
  hyperlink: `${OFFICE_REL}/hyperlink`,
  image: `${OFFICE_REL}/image`,
  coreProperties:
    "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
  chart: `${OFFICE_REL}/chart`,
  package: `${OFFICE_REL}/package`,
  worksheet: `${OFFICE_REL}/worksheet`,
  styles: `${OFFICE_REL}/styles`,
  sharedStrings: `${OFFICE_REL}/sharedStrings`,
} as const;

export const CONTENT_TYPE = {
  rels: "application/vnd.openxmlformats-package.relationships+xml",
  xml: "application/xml",
  presentation:
    "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
  presProps: "application/vnd.openxmlformats-officedocument.presentationml.presProps+xml",
  slide: "application/vnd.openxmlformats-officedocument.presentationml.slide+xml",
  slideLayout: "application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml",
  slideMaster: "application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml",
  tableStyles: "application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml",
  notesSlide: "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
  notesMaster: "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml",
  theme: "application/vnd.openxmlformats-officedocument.theme+xml",
  coreProperties: "application/vnd.openxmlformats-package.core-properties+xml",
  viewProps: "application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml",
  chart: "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  workbook: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
  worksheet: "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
  styles: "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
  sharedStrings: "application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml",
} as const;

const IMAGE = {
  bmp: "image/bmp",
  gif: "image/gif",
  jpeg: "image/jpeg",
  png: "image/png",
  tiff: "image/tiff",
} as const;
const ALREADY_COMPRESSED: ReadonlySet<string> = new Set([IMAGE.gif, IMAGE.jpeg, IMAGE.png]);
const PRINTER_SETTINGS = ["presentationml", "spreadsheetml", "wordprocessingml"].map(
  kind => `application/vnd.openxmlformats-officedocument.${kind}.printerSettings`,
);
const DEFAULT_TYPES: ReadonlyMap<string, readonly string[]> = new Map([
  ["bin", PRINTER_SETTINGS],
  ["bmp", [IMAGE.bmp]],
  ["emf", ["image/x-emf"]],
  ["fntdata", ["application/x-fontdata"]],
  ["gif", [IMAGE.gif]],
  ["jpe", [IMAGE.jpeg]],
  ["jpeg", [IMAGE.jpeg]],
  ["jpg", [IMAGE.jpeg]],
  ["mov", ["video/quicktime"]],
  ["mp4", ["video/mp4"]],
  ["mpg", ["video/mpeg"]],
  ["png", [IMAGE.png]],
  ["rels", [CONTENT_TYPE.rels]],
  ["tif", [IMAGE.tiff]],
  ["tiff", [IMAGE.tiff]],
  ["vid", ["video/unknown"]],
  ["wdp", ["image/vnd.ms-photo"]],
  ["wmf", ["image/x-wmf"]],
  ["wmv", ["video/x-ms-wmv"]],
  ["xlsx", [CONTENT_TYPE.xlsx]],
  ["xml", [CONTENT_TYPE.xml]],
]);

export type PartName = `/${string}`;

export interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

interface Part {
  contentType: string;
  data: Uint8Array | Document;
}

const ROOT: PartName = "/";
const TYPES_ENTRY = "[Content_Types].xml";
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const ZIP_TIME = new Date(1980, 0, 1);

export function parseXml(text: string): Document {
  return new DOMParser({ onError: onErrorStopParsing }).parseFromString(text, "application/xml");
}

export function serializeXml(doc: Document): string {
  return (
    DECLARATION +
    new XMLSerializer().serializeToString(doc.documentElement!).replaceAll("\r", "&#13;")
  );
}

export function children(parent: Element, ns: string, localName: string): Element[] {
  const found: Element[] = [];
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === node.ELEMENT_NODE) {
      const element = node as Element;
      if (element.namespaceURI === ns && element.localName === localName) found.push(element);
    }
  }
  return found;
}

export function child(parent: Element, ns: string, localName: string): Element | undefined {
  return children(parent, ns, localName)[0];
}

export function make(
  doc: Document,
  ns: string,
  qualifiedName: string,
  attrs: Record<string, string | number> = {},
): Element {
  const element = doc.createElementNS(ns, qualifiedName);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, String(value));
  return element;
}

export function sub(
  parent: Element,
  ns: string,
  qualifiedName: string,
  attrs: Record<string, string | number> = {},
): Element {
  const element = make(parent.ownerDocument!, ns, qualifiedName, attrs);
  parent.appendChild(element);
  return element;
}

export function escapeXml(text: string): string {
  return text.replace(
    /[<>&"\t\n\r]/g,
    ch =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "\t": "&#9;",
        "\n": "&#10;",
        "\r": "&#13;",
      })[ch]!,
  );
}

function extension(name: string): string {
  return posix.extname(name).slice(1).toLowerCase();
}

function stem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && /[^.]/.test(name.slice(0, dot)) ? name.slice(0, dot) : name;
}

function relsName(source: PartName): PartName {
  const dir = posix.dirname(source);
  return posix.join(
    dir,
    "_rels",
    `${source === ROOT ? "" : posix.basename(source)}.rels`,
  ) as PartName;
}

function sourceOf(rels: PartName): PartName {
  const dir = posix.dirname(posix.dirname(rels));
  const base = posix.basename(rels).slice(0, -".rels".length);
  return (base ? posix.join(dir, base) : ROOT) as PartName;
}

function resolve(source: PartName, target: string): PartName {
  return (
    target.startsWith("/") ? posix.normalize(target) : posix.join(posix.dirname(source), target)
  ) as PartName;
}

function parseRels(source: PartName, text: string): Rel[] {
  const root = parseXml(text).documentElement!;
  return children(root, NS.rels, "Relationship").map(node => {
    const external = node.getAttribute("TargetMode") === "External";
    const target = node.getAttribute("Target") ?? "";
    return {
      id: node.getAttribute("Id") ?? "",
      type: node.getAttribute("Type") ?? "",
      target: external ? target : resolve(source, target),
      external,
    };
  });
}

function byKey(a: readonly [string, string], b: readonly [string, string]): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rIdNumber(id: string): number {
  return /^rId\d+$/.test(id) ? Number(id.slice(3)) : 0;
}

function byId(rels: readonly Rel[]): Rel[] {
  return [...rels].sort(
    (a, b) => rIdNumber(a.id) - rIdNumber(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

function writeRels(source: PartName, rels: readonly Rel[]): string {
  const items = rels.map(rel => {
    const target = rel.external ? rel.target : posix.relative(posix.dirname(source), rel.target);
    const mode = rel.external ? ' TargetMode="External"' : "";
    return `<Relationship Id="${escapeXml(rel.id)}" Type="${escapeXml(rel.type)}" Target="${escapeXml(xmlCompatible(target))}"${mode}/>`;
  });
  return `${DECLARATION}<Relationships xmlns="${NS.rels}">${items.join("")}</Relationships>`;
}

export class Package {
  private constructor(
    private readonly parts: Map<PartName, Part>,
    private readonly relations: Map<PartName, Rel[]>,
  ) {}

  static create(): Package {
    return new Package(new Map(), new Map());
  }

  static open(bytes: Uint8Array): Package {
    const entries = unzipSync(bytes);
    const typesEntry = entries[TYPES_ENTRY];
    if (!typesEntry) throw new Error(`not an OPC package: ${TYPES_ENTRY} is missing`);
    const types = parseXml(strFromU8(typesEntry)).documentElement!;
    const defaults = new Map(
      children(types, NS.types, "Default").map(node => [
        (node.getAttribute("Extension") ?? "").toLowerCase(),
        node.getAttribute("ContentType") ?? "",
      ]),
    );
    const overrides = new Map(
      children(types, NS.types, "Override").map(node => [
        (node.getAttribute("PartName") ?? "").toLowerCase(),
        node.getAttribute("ContentType") ?? "",
      ]),
    );
    const parts = new Map<PartName, Part>();
    const relations = new Map<PartName, Rel[]>();
    for (const [entry, data] of Object.entries(entries)) {
      if (entry === TYPES_ENTRY || entry.endsWith("/")) continue;
      const name = `/${entry}` as PartName;
      if (name.endsWith(".rels")) {
        const source = sourceOf(name);
        relations.set(source, parseRels(source, strFromU8(data)));
        continue;
      }
      const contentType = overrides.get(name.toLowerCase()) ?? defaults.get(extension(name));
      if (contentType) parts.set(name, { contentType, data });
    }
    for (const [source, rels] of relations)
      relations.set(
        source,
        rels.filter(rel => rel.external || parts.has(rel.target as PartName)),
      );
    return new Package(parts, relations);
  }

  has(name: PartName): boolean {
    return this.parts.has(name);
  }

  contentType(name: PartName): string {
    return this.part(name).contentType;
  }

  retype(name: PartName, contentType: string): void {
    this.part(name).contentType = contentType;
  }

  xml(name: PartName): Document {
    const part = this.part(name);
    if (part.data instanceof Uint8Array) part.data = parseXml(strFromU8(part.data));
    return part.data;
  }

  add(name: PartName, contentType: string, data: Uint8Array | Document | string): void {
    if (this.parts.has(name)) throw new Error(`part ${name} already exists`);
    this.parts.set(name, { contentType, data: typeof data === "string" ? parseXml(data) : data });
  }

  nextPartname(pattern: (number: number) => PartName): PartName {
    const prefix = pattern(42).slice(0, pattern(42).indexOf("42"));
    const taken = [...this.parts.keys()].filter(name => name.startsWith(prefix));
    for (let number = taken.length + 1; number > 0; number--) {
      const name = pattern(number);
      if (!taken.includes(name)) return name;
    }
    throw new Error(`no free part name like ${pattern(1)}`);
  }

  data(name: PartName): Uint8Array {
    const data = this.part(name).data;
    return data instanceof Uint8Array ? data : strToU8(serializeXml(data));
  }

  *iterRels(): Generator<Readonly<{ source: PartName; rel: Rel }>> {
    const visited = new Set<PartName>();
    const walk = function* (
      pkg: Package,
      source: PartName,
    ): Generator<Readonly<{ source: PartName; rel: Rel }>> {
      for (const rel of pkg.rels(source)) {
        yield { source, rel };
        const target = rel.target as PartName;
        if (rel.external || visited.has(target)) continue;
        visited.add(target);
        yield* walk(pkg, target);
      }
    };
    yield* walk(this, ROOT);
  }

  nextImagePartname(ext: string): PartName {
    const taken = [...this.parts.keys()]
      .filter(name => name.startsWith("/ppt/media/image"))
      .flatMap(name => {
        const index = /^[a-zA-Z]+([1-9][0-9]*)?/.exec(stem(posix.basename(name)))?.[1];
        return index ? [Number(index)] : [];
      })
      .sort((a, b) => a - b);
    const free = taken.findIndex((used, index) => index + 1 < used);
    return `/ppt/media/image${free < 0 ? taken.length + 1 : free + 1}.${ext}`;
  }

  rels(source: PartName): readonly Rel[] {
    return this.relations.get(source) ?? [];
  }

  rel(source: PartName, id: string): Rel {
    const found = this.rels(source).find(rel => rel.id === id);
    if (!found) throw new Error(`${source} has no relationship ${id}`);
    return found;
  }

  related(source: PartName, type: string): PartName[] {
    return this.rels(source)
      .filter(rel => rel.type === type && !rel.external)
      .map(rel => rel.target as PartName);
  }

  relate(source: PartName, type: string, target: string, external = false): string {
    const rels = this.relations.get(source) ?? [];
    const existing = rels.find(
      rel => rel.type === type && rel.target === target && rel.external === external,
    );
    if (existing) return existing.id;
    const taken = new Set(rels.map(rel => rel.id));
    let number = rels.length + 1;
    while (taken.has(`rId${number}`)) number--;
    const id = `rId${number}`;
    this.relations.set(source, [...rels, { id, type, target, external }]);
    return id;
  }

  unrelate(source: PartName, id: string): void {
    this.relations.set(
      source,
      this.rels(source).filter(rel => rel.id !== id),
    );
  }

  prune(): void {
    const reached = new Set<PartName>([ROOT]);
    const queue: PartName[] = [ROOT];
    for (let source = queue.pop(); source; source = queue.pop()) {
      for (const rel of this.rels(source)) {
        const target = rel.target as PartName;
        if (rel.external || reached.has(target) || !this.parts.has(target)) continue;
        reached.add(target);
        queue.push(target);
      }
    }
    for (const name of this.parts.keys()) if (!reached.has(name)) this.parts.delete(name);
    for (const source of this.relations.keys())
      if (!reached.has(source)) this.relations.delete(source);
  }

  save(order: (rels: readonly Rel[]) => readonly Rel[] = byId): Uint8Array {
    this.prune();
    const defaults = new Map([
      ["rels", CONTENT_TYPE.rels as string],
      ["xml", CONTENT_TYPE.xml as string],
    ]);
    const overrides = new Map<PartName, string>();
    for (const [name, part] of this.parts) {
      const ext = extension(name);
      if (DEFAULT_TYPES.get(ext)?.includes(part.contentType)) defaults.set(ext, part.contentType);
      else overrides.set(name, part.contentType);
    }
    const typeItems = [
      ...[...defaults]
        .sort(byKey)
        .map(
          ([ext, type]) =>
            `<Default Extension="${escapeXml(ext)}" ContentType="${escapeXml(type)}"/>`,
        ),
      ...[...overrides]
        .sort(byKey)
        .map(
          ([name, type]) =>
            `<Override PartName="${escapeXml(name)}" ContentType="${escapeXml(type)}"/>`,
        ),
    ];
    const files: Zippable = {
      [TYPES_ENTRY]: strToU8(
        `${DECLARATION}<Types xmlns="${NS.types}">${typeItems.join("")}</Types>`,
      ),
    };
    for (const [source, rels] of this.relations) {
      if (rels.length) files[relsName(source).slice(1)] = strToU8(writeRels(source, order(rels)));
    }
    for (const [name, part] of this.parts) {
      const bytes = part.data instanceof Uint8Array ? part.data : strToU8(serializeXml(part.data));
      files[name.slice(1)] = ALREADY_COMPRESSED.has(part.contentType)
        ? [bytes, { level: 0 }]
        : bytes;
    }
    return zipSync(files, { mtime: ZIP_TIME });
  }

  private part(name: PartName): Part {
    const found = this.parts.get(name);
    if (!found) throw new Error(`no part ${name}`);
    return found;
  }
}
