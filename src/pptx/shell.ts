import type { Element } from "@xmldom/xmldom";
import { strFromU8 } from "fflate";
import { elements, find, findAll, is, iter, remove, type Tag, walk } from "./oxml.ts";
import {
  CONTENT_TYPE,
  NS,
  type Package,
  parseXml,
  type PartName,
  REL,
  type Rel,
} from "./package.ts";
import { DEFAULT_TABLE_STYLE, type Presentation } from "./presentation.ts";
import { retarget } from "./timing.ts";

type Allowed = Readonly<{ children: readonly Tag[]; extensions: readonly string[] }>;

const OFFICE = "application/vnd.openxmlformats-officedocument";
const CARRIED: ReadonlySet<string> = new Set([
  CONTENT_TYPE.slideMaster,
  CONTENT_TYPE.slideLayout,
  CONTENT_TYPE.theme,
  CONTENT_TYPE.tableStyles,
  CONTENT_TYPE.presProps,
  CONTENT_TYPE.viewProps,
  CONTENT_TYPE.chart,
  CONTENT_TYPE.xlsx,
  "application/x-fontdata",
  `${OFFICE}.themeOverride+xml`,
  `${OFFICE}.drawingml.chartshapes+xml`,
  `${OFFICE}.drawingml.diagramData+xml`,
  `${OFFICE}.drawingml.diagramLayout+xml`,
  `${OFFICE}.drawingml.diagramStyle+xml`,
  `${OFFICE}.drawingml.diagramColors+xml`,
  "application/vnd.ms-office.drawingml.diagramDrawing+xml",
  "application/vnd.ms-office.chartex+xml",
  "application/vnd.ms-office.chartstyle+xml",
  "application/vnd.ms-office.chartcolorstyle+xml",
  "application/inkml+xml",
  `${OFFICE}.vmlDrawing`,
  `${OFFICE}.oleObject`,
  `${OFFICE}.wordprocessingml.document`,
  `${OFFICE}.presentationml.presentation`,
  "application/vnd.ms-excel",
  "application/msword",
  "application/vnd.ms-powerpoint",
]);
const CARRIED_KIND = /^(image|audio|video|model)\//;
const CARRIED_LINK = /\/(hyperlink|image|audio|video|media|oleObject)$/;
const IMPLIED: ReadonlySet<string> = new Set([REL.slideMaster, REL.theme, REL.themeOverride]);

const PRESENTATION: Allowed = {
  children: [
    "p:sldMasterIdLst",
    "p:sldIdLst",
    "p:sldSz",
    "p:notesSz",
    "p:embeddedFontLst",
    "p:kinsoku",
    "p:defaultTextStyle",
  ],
  extensions: ["{EFAFB233-063F-42B5-8137-9DF3F51BA10A}"],
};
const SETTINGS: ReadonlyMap<string, Allowed> = new Map([
  [
    CONTENT_TYPE.presProps,
    {
      children: [],
      extensions: [
        "{E76CE94A-603C-4142-B9EB-6D1370010A27}",
        "{D31A062A-798A-4329-ABDD-BBA856620510}",
      ],
    },
  ],
  [
    CONTENT_TYPE.viewProps,
    {
      children: ["p:normalViewPr", "p:slideViewPr", "p:notesTextViewPr", "p:gridSpacing"],
      extensions: [],
    },
  ],
]);
const LINKS: readonly Tag[] = ["a:hlinkClick", "a:hlinkHover", "a:hlinkMouseOver"];

export function keepShell(presentation: Presentation): string[] {
  const { pkg, part } = presentation;
  for (const rel of pkg.rels("/")) if (rel.target !== part) pkg.unrelate("/", rel.id);
  pkg.retype(part, CONTENT_TYPE.presentation);
  trim(presentation.root, PRESENTATION);
  const dropped: string[] = [];
  const seen = new Set<PartName>([part]);
  for (const source of seen) {
    const type = pkg.contentType(source);
    const settings = SETTINGS.get(type);
    if (settings) trim(pkg.xml(source).documentElement!, settings);
    if (type === CONTENT_TYPE.slideMaster || type === CONTENT_TYPE.slideLayout)
      inactive(pkg.xml(source).documentElement!);
    const refused = pkg.rels(source).filter(rel => settings !== undefined || !carried(pkg, rel));
    for (const rel of refused) pkg.unrelate(source, rel.id);
    if (refused.length && type.endsWith("+xml"))
      dropped.push(...cut(pkg.xml(source).documentElement!, new Set(refused.map(rel => rel.id))));
    for (const rel of pkg.rels(source)) if (!rel.external) seen.add(rel.target as PartName);
  }
  pkg.prune();
  return dropped;
}

export function shellParts({ pkg, part }: Presentation): PartName[] {
  const masters = pkg.related(part, REL.slideMaster);
  return [...masters, ...masters.flatMap(master => pkg.related(master, REL.slideLayout))];
}

export function dropUnusedStyles(presentation: Presentation): void {
  const { pkg, part, slides } = presentation;
  const roots = [
    ...slides.map(slide => slide.root),
    ...shellParts(presentation).map(source => pkg.xml(source).documentElement!),
  ];
  const used = new Set(
    roots.flatMap(root =>
      [...iter(root, ["a:tableStyleId"])].map(node => node.textContent?.trim()),
    ),
  );
  const unused = (list: Element) =>
    findAll(list, "a:tblStyle").filter(style => !used.has(style.getAttribute("styleId") ?? ""));
  for (const source of pkg.related(part, REL.tableStyles)) {
    if (!unused(parseXml(strFromU8(pkg.data(source))).documentElement!).length) continue;
    const list = pkg.xml(source).documentElement!;
    for (const style of unused(list)) {
      remove(style);
      if (list.getAttribute("def") === style.getAttribute("styleId"))
        list.setAttribute("def", DEFAULT_TABLE_STYLE);
    }
  }
}

export function dropUnused(presentation: Presentation): void {
  const { pkg } = presentation;
  for (const source of shellParts(presentation)) {
    const root = pkg.xml(source).documentElement!;
    const used = new Set([...walk(root)].flatMap(node => references(node)));
    const drawings = pkg
      .rels(source)
      .filter(
        rel =>
          used.has(rel.id) &&
          !rel.external &&
          pkg.contentType(rel.target as PartName).endsWith("diagramData+xml"),
      );
    for (const rel of drawings)
      for (const node of walk(pkg.xml(rel.target as PartName).documentElement!))
        if (node.localName === "dataModelExt") used.add(node.getAttribute("relId") ?? "");
    const vml = [...iter(root, ["p:oleObj"])].some(node => node.hasAttribute("spid"));
    for (const rel of pkg.rels(source)) {
      if (IMPLIED.has(rel.type) || used.has(rel.id) || (vml && rel.type === REL.vmlDrawing))
        continue;
      pkg.unrelate(source, rel.id);
    }
  }
}

function carried(pkg: Package, rel: Rel): boolean {
  if (rel.external) return CARRIED_LINK.test(rel.type);
  const type = pkg.contentType(rel.target as PartName);
  return CARRIED.has(type) || CARRIED_KIND.test(type);
}

function trim(root: Element, { children, extensions }: Allowed): void {
  for (const node of elements(root))
    if (!is(node, "p:extLst") && !children.some(tag => is(node, tag))) remove(node);
  for (const list of [...iter(root, ["p:extLst"])]) {
    if (list.parentNode === root)
      for (const extension of findAll(list, "p:ext"))
        if (!extensions.includes(extension.getAttribute("uri") ?? "")) remove(extension);
    if (list.parentNode !== root || !elements(list).length) remove(list);
  }
}

function inactive(root: Element): void {
  [...iter(root, ["p:custDataLst", "p:controls"])].forEach(remove);
  [...iter(root, LINKS)]
    .filter(node => node.getAttribute("action")?.startsWith("ppaction://macro"))
    .forEach(remove);
}

function references(node: Element): string[] {
  return Array.from(node.attributes).flatMap(attribute =>
    attribute.namespaceURI === NS.r ? [attribute.value] : [],
  );
}

function cut(root: Element, gone: ReadonlySet<string>): string[] {
  const holders = [...walk(root)].filter(node => references(node).some(id => gone.has(id)));
  const links = holders.filter(node => LINKS.some(tag => is(node, tag)));
  links.forEach(remove);
  const rest = new Set(
    holders.filter(node => !links.includes(node)).map(node => shapeOf(node) ?? node),
  );
  return [...rest].flatMap(node => {
    remove(node);
    const own = [...iter(node, ["p:cNvPr"])];
    if (!own.length) return [];
    retarget(
      root,
      new Map(),
      new Set(own.map(properties => Number(properties.getAttribute("id")))),
    );
    const layout = find(root, "p:cSld")?.getAttribute("name");
    return [
      `${layout ? `模板版式「${layout}」` : "模板母版"}上的「${own[0]!.getAttribute("name")}」里有不能带出去的东西（宏、加载项这类），整块没放进 PPTX`,
    ];
  });
}

function shapeOf(node: Element): Element | undefined {
  for (let at = node; at.parentNode?.nodeType === node.ELEMENT_NODE; at = at.parentNode as Element)
    if (is(at.parentNode as Element, "p:spTree")) return at;
  return undefined;
}
