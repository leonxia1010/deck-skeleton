import type { Element } from "@xmldom/xmldom";
import { isDeepStrictEqual } from "node:util";
import { imageBytes, leadsOut, resolve } from "./blocks/image.ts";
import { renderBlocks } from "./blocks/index.ts";
import { ColorError, fillElement, parsePaint } from "./color.ts";
import { type Context, child, warn } from "./context.ts";
import { addImagePart } from "./media.ts";
import { expandBlocks } from "./macros.ts";
import {
  elements,
  find,
  findAll,
  FILL_TAGS,
  getOrAdd,
  insert,
  iter,
  make,
  remove,
  removeChildren,
  setText,
  sub,
  type Tag,
  walk,
} from "./oxml.ts";
import { NS, type PartName, REL, serializeXml } from "./package.ts";
import type { Layout, Presentation } from "./presentation.ts";
import { OSError, ValueError } from "../python.ts";
import type { Block, Document, Layer, LayoutRef, Panel } from "./schema.ts";
import { shellParts } from "./shell.ts";
import { blankLayout } from "./template.ts";
import { type ColorMap, SCHEME_COLORS, seenThrough, slotOf, type Swap, swapIn } from "./theme.ts";
import { retarget } from "./timing.ts";

export const SHAPES = new Set([
  "sp",
  "grpSp",
  "graphicFrame",
  "cxnSp",
  "pic",
  "contentPart",
  "AlternateContent",
]);
const BARE: Layer = {
  from: null,
  color_map: null,
  bg_color: null,
  bg_image: null,
  master: true,
  as_is: false,
  blocks: [],
};
const PAGE_MARK = "‹#›";

export function core(shape: Element): Element {
  if (shape.localName !== "AlternateContent") return shape;
  const choice = elements(shape)[0];
  return (choice && elements(choice)[0]) ?? shape;
}

export function nonVisual(
  shape: Element,
): Readonly<{ id: number; placeholder: boolean; hidden: boolean }> {
  const info = elements(core(shape))[0];
  const properties = info && find(info, "p:cNvPr");
  const visual = info && find(info, "p:nvPr");
  return {
    id: Number(properties?.getAttribute("id")),
    placeholder: !!(visual && find(visual, "p:ph")),
    hidden: ["1", "true"].includes(properties?.getAttribute("hidden") ?? ""),
  };
}

export function shapeId(shape: Element): number {
  return nonVisual(shape).id;
}

export function topShapes(root: Element): Element[] {
  const data = find(root, "p:cSld");
  const tree = data && find(data, "p:spTree");
  return tree
    ? elements(tree).filter(
        shape => SHAPES.has(shape.localName ?? "") && !nonVisual(shape).placeholder,
      )
    : [];
}

export function hiddenShapes(root: Element): Element[] {
  const within = (parent: Element): Element[] =>
    elements(parent).flatMap(shape => {
      if (!SHAPES.has(shape.localName ?? "")) return [];
      if (nonVisual(shape).hidden) return [shape];
      return shape.localName === "AlternateContent"
        ? elements(shape).flatMap(within)
        : within(shape);
    });
  const data = find(root, "p:cSld"),
    tree = data && find(data, "p:spTree");
  return tree ? within(tree) : [];
}

export function firstMaster(presentation: Presentation): PartName {
  const list = find(presentation.root, "p:sldMasterIdLst");
  const entry = list && find(list, "p:sldMasterId");
  return presentation.pkg.rel(presentation.part, entry?.getAttributeNS(NS.r, "id") ?? "")
    .target as PartName;
}

export function drawLayers(
  presentation: Presentation,
  document: Document,
  base: Context,
): (panel: Panel, index: number) => Layout {
  const master = firstMaster(presentation);
  paint(presentation, master, document.master ?? BARE, child(base, {}, "master"), true);
  const found = Object.entries(document.layouts).map(
    ([name, layer]) =>
      [
        name,
        layer,
        layer.from === null ? undefined : shellLayout(presentation, layer.from),
      ] as const,
  );
  const claimed = new Set<PartName>();
  const layouts = new Map(
    found.map(([name, , shell]) => {
      const layout = !shell
        ? blankCopy(presentation, master, blankLayout(presentation), name)
        : claimed.has(shell.part)
          ? addLayout(presentation, masterOf(presentation, shell.part), shell, name)
          : shell;
      claimed.add(layout.part);
      return [name, { part: layout.part, name }] as const;
    }),
  );
  for (const [name, layer] of found) {
    const { part } = layouts.get(name)!;
    find(presentation.pkg.xml(part).documentElement!, "p:cSld")!.setAttribute("name", name);
    if (!layer.as_is)
      paint(presentation, part, layer, child(on(base, layer), {}, `layouts/${name}`), false);
  }
  const drawn = [...layouts.values()];
  const plain =
    document.panels.some(panel => panel.layout === null || !layouts.has(panel.layout)) ||
    !drawn.some(layout => masterOf(presentation, layout.part) === master);
  const bare = plain ? bareLayout(presentation, master) : undefined;
  keepOnly(presentation, [
    ...drawn,
    ...(bare && !drawn.some(layout => layout.part === bare.part) ? [bare] : []),
  ]);
  return (panel, index) => {
    if (panel.layout === null) return bare!;
    const found = layouts.get(panel.layout);
    if (found) return found;
    base.env.warnings.push(
      `[slide ${index + 1}] 版式「${panel.layout}」不在 layouts 里，这页只套了母版`,
    );
    return bare!;
  };
}

function masterOf(presentation: Presentation, layout: PartName): PartName {
  return presentation.pkg.related(layout, REL.slideMaster)[0]!;
}

function keepOnly(presentation: Presentation, layouts: readonly Layout[]): void {
  const pkg = presentation.pkg;
  const first = firstMaster(presentation);
  for (const entry of findAll(find(presentation.root, "p:sldMasterIdLst")!, "p:sldMasterId")) {
    const id = entry.getAttributeNS(NS.r, "id") ?? "";
    const master = pkg.rel(presentation.part, id).target as PartName;
    const kept = layouts
      .filter(layout => masterOf(presentation, layout.part) === master)
      .map(layout => layout.part);
    if (!kept.length && master !== first) {
      pkg.unrelate(presentation.part, id);
      remove(entry);
      continue;
    }
    const list = find(pkg.xml(master).documentElement!, "p:sldLayoutIdLst")!;
    const items = new Map(
      findAll(list, "p:sldLayoutId").map(item => {
        const link = item.getAttributeNS(NS.r, "id") ?? "";
        return [pkg.rel(master, link).target as PartName, { item, link }] as const;
      }),
    );
    for (const [part, { item, link }] of items) {
      remove(item);
      if (!kept.includes(part)) pkg.unrelate(master, link);
    }
    for (const part of kept) list.appendChild(items.get(part)!.item);
  }
}

export function dropHidden(presentation: Presentation): void {
  for (const part of shellParts(presentation)) {
    const root = presentation.pkg.xml(part).documentElement!,
      gone = new Set<number>();
    for (const shape of hiddenShapes(root)) {
      if (root.localName === "sldMaster" && nonVisual(shape).placeholder) {
        hollow(shape);
        continue;
      }
      for (const properties of iter(shape, ["p:cNvPr"]))
        gone.add(Number(properties.getAttribute("id")));
      remove(shape);
    }
    if (gone.size) retarget(root, new Map(), gone);
  }
}

function hollow(placeholder: Element): void {
  for (const properties of iter(placeholder, ["p:cNvPr"])) {
    properties.setAttribute("name", "");
    for (const attribute of ["descr", "title"]) properties.removeAttribute(attribute);
  }
  for (const body of iter(placeholder, ["p:txBody"])) {
    findAll(body, "a:p").forEach(remove);
    sub(body, "a:p");
  }
}

function moves(blocks: readonly Block[], drawn: readonly Element[][]): Map<number, number> {
  const from = new Map<number, Element[]>();
  blocks.forEach((block, k) => {
    const id =
      typeof block.from === "number"
        ? block.from
        : typeof block.keep === "number"
          ? block.keep
          : null;
    if (id !== null) from.set(id, [...(from.get(id) ?? []), ...drawn[k]!]);
  });
  return new Map(
    [...from].flatMap(([id, shapes]) =>
      shapes.length === 1 ? [[id, shapeId(shapes[0]!)] as const] : [],
    ),
  );
}

function shellLayout(presentation: Presentation, from: LayoutRef): Layout | undefined {
  const [name, nth] = typeof from === "string" ? [from, 1] : [from.name, from.nth];
  return presentation.layouts().filter(layout => layout.name === name)[nth - 1];
}

function paint(
  presentation: Presentation,
  part: PartName,
  layer: Layer,
  ctx: Context,
  master: boolean,
): void {
  const root = presentation.pkg.xml(part).documentElement!;
  const tree = find(find(root, "p:cSld")!, "p:spTree")!;
  const kept = new Map<number, Element[]>();
  for (const shape of topShapes(root)) {
    kept.set(shapeId(shape), [...(kept.get(shapeId(shape)) ?? []), shape]);
    remove(shape);
  }
  const link = (url: string) => presentation.pkg.relate(part, REL.hyperlink, url, true);
  const blocks = expandBlocks(
    layer.blocks,
    (path, message) => ctx.env.warnings.push(`${path}: ${message}`),
    ctx.path,
  );
  const gone = new Set(
    [...kept.values()]
      .flat()
      .flatMap(shape => [...iter(shape, ["p:cNvPr"])].map(node => Number(node.getAttribute("id")))),
  );
  const drawn = renderBlocks({ presentation, part, tree, kept }, blocks, { ...ctx, link });
  retarget(root, moves(blocks, drawn), gone);
  for (const field of iter(tree, ["a:fld"])) {
    const text = field.getAttribute("type") === "slidenum" ? find(field, "a:t") : undefined;
    if (text) setText(text, PAGE_MARK);
  }
  layerBackground(presentation, part, root, layer, ctx, master);
  if (master) return;
  if (layer.color_map) writeMap(presentation, part, layer.color_map);
  if (layer.master) root.removeAttribute("showMasterSp");
  else root.setAttribute("showMasterSp", "0");
}

export function on(ctx: Context, layout: Layer | undefined): Context {
  return layout?.color_map
    ? { ...ctx, env: { ...ctx.env, scheme: seenThrough(ctx.env.scheme, layout.color_map) } }
    : ctx;
}

const mapOf = (presentation: Presentation, layout: PartName) =>
  find(presentation.pkg.xml(masterOf(presentation, layout)).documentElement!, "p:clrMap");

export function swapOn(presentation: Presentation, layout: PartName): Swap | null {
  return swapIn(presentation.pkg.xml(layout).documentElement!, mapOf(presentation, layout));
}

function writeMap(presentation: Presentation, layout: PartName, map: ColorMap): void {
  if (isDeepStrictEqual(swapOn(presentation, layout)?.map ?? {}, map)) return;
  const usual = mapOf(presentation, layout);
  mapColors(
    presentation,
    layout,
    "a:overrideClrMapping",
    Object.fromEntries(SCHEME_COLORS.map(name => [name, slotOf(usual, map[name] ?? name)])),
  );
}

function mapColors(
  presentation: Presentation,
  layout: PartName,
  tag: Tag,
  slots: Readonly<Record<string, string>> = {},
): void {
  const override = getOrAdd(presentation.pkg.xml(layout).documentElement!, "p:clrMapOvr", [
    "p:transition",
    "p:timing",
    "p:hf",
    "p:extLst",
  ]);
  elements(override).forEach(remove);
  sub(override, tag, slots);
}

function blankCopy(
  presentation: Presentation,
  master: PartName,
  blank: Layout,
  name: string,
): Layout {
  const swaps = swapOn(presentation, blank.part) !== null,
    layout = addLayout(presentation, master, blank, name);
  if (swaps) mapColors(presentation, layout.part, "a:masterClrMapping");
  return layout;
}

function bareLayout(presentation: Presentation, master: PartName): Layout {
  const blank = blankLayout(presentation);
  const root = presentation.pkg.xml(blank.part).documentElement!;
  const clean =
    masterOf(presentation, blank.part) === master &&
    !swapOn(presentation, blank.part) &&
    root.getAttribute("showMasterSp") !== "0" &&
    !find(find(root, "p:cSld")!, "p:bg") &&
    topShapes(root).every(shape => nonVisual(shape).hidden);
  if (clean) return blank;
  const names = new Set(presentation.layouts().map(layout => layout.name));
  let number = 2;
  while (names.has(`${blank.name} ${number}`)) number += 1;
  const layout = blankCopy(presentation, master, blank, `${blank.name} ${number}`);
  const fresh = presentation.pkg.xml(layout.part).documentElement!;
  topShapes(fresh).forEach(remove);
  findAll(find(fresh, "p:cSld")!, "p:bg").forEach(remove);
  fresh.removeAttribute("showMasterSp");
  return layout;
}

function addLayout(
  presentation: Presentation,
  master: PartName,
  from: Layout,
  name: string,
): Layout {
  const pkg = presentation.pkg;
  const part = pkg.nextPartname(number => `/ppt/slideLayouts/slideLayout${number}.xml`);
  pkg.add(part, pkg.contentType(from.part), serializeXml(pkg.xml(from.part)));
  const ids = new Map(
    pkg
      .rels(from.part)
      .map(rel => [
        rel.id,
        rel.type === REL.slideMaster
          ? pkg.relate(part, REL.slideMaster, master)
          : pkg.relate(part, rel.type, rel.target, rel.external),
      ]),
  );
  const root = pkg.xml(part).documentElement!;
  for (const node of walk(root)) {
    for (const attribute of Array.from(node.attributes)) {
      if (attribute.namespaceURI === NS.r && ids.has(attribute.value))
        attribute.value = ids.get(attribute.value)!;
    }
  }
  find(root, "p:cSld")!.setAttribute("name", name);
  for (const attribute of ["type", "matchingName", "preserve", "userDrawn"])
    root.removeAttribute(attribute);
  const masterRoot = pkg.xml(master).documentElement!;
  const list = getOrAdd(masterRoot, "p:sldLayoutIdLst", [
    "p:transition",
    "p:timing",
    "p:hf",
    "p:txStyles",
    "p:extLst",
  ]);
  const used = idEntries(presentation).map(entry => Number(entry.getAttribute("id")));
  const entry = sub(list, "p:sldLayoutId", { id: Math.max(2147483647, ...used) + 1 });
  entry.setAttributeNS(NS.r, "r:id", pkg.relate(master, REL.slideLayout, part));
  return { part, name };
}

function idEntries(presentation: Presentation): Element[] {
  const pkg = presentation.pkg;
  const list = find(presentation.root, "p:sldMasterIdLst");
  return (list ? findAll(list, "p:sldMasterId") : []).flatMap(entry => {
    const master = pkg.rel(presentation.part, entry.getAttributeNS(NS.r, "id") ?? "")
      .target as PartName;
    const layouts = find(pkg.xml(master).documentElement!, "p:sldLayoutIdLst");
    return [entry, ...(layouts ? findAll(layouts, "p:sldLayoutId") : [])];
  });
}

export type Backdrop = Readonly<{ bg_color: string | null; bg_image: string | null }>;

function layerBackground(
  presentation: Presentation,
  part: PartName,
  root: Element,
  layer: Backdrop,
  ctx: Context,
  master: boolean,
): void {
  const data = find(root, "p:cSld")!;
  findAll(data, "p:bg").forEach(remove);
  if (master) {
    const bg = make(data.ownerDocument!, "p:bg");
    data.insertBefore(bg, find(data, "p:spTree") ?? null);
    sub(sub(bg, "p:bgRef", { idx: 1001 }), "a:schemeClr", { val: "bg1" });
  }
  background(presentation, part, root, layer, ctx);
}

export function background(
  presentation: Presentation,
  part: PartName,
  root: Element,
  { bg_color: bgColor, bg_image: bgImage }: Backdrop,
  ctx: Context,
): void {
  if (bgImage && picture(presentation, part, root, bgImage, ctx)) return;
  if (!bgColor) return;
  let paint;
  try {
    paint = parsePaint(bgColor);
  } catch (error) {
    if (!(error instanceof ColorError)) throw error;
    warn(ctx, `bg_color ignored (${error.message})`);
    return;
  }
  if (paint === null) return;
  const properties = backgroundProperties(find(root, "p:cSld")!);
  removeChildren(properties, FILL_TAGS);
  insert(properties, 0, fillElement(root.ownerDocument!, paint));
}

function picture(
  presentation: Presentation,
  part: PartName,
  root: Element,
  source: string,
  ctx: Context,
): boolean {
  const path = resolve(source, ctx);
  if (path === null) {
    warn(ctx, `bg_image not found: ${JSON.stringify(source)}${leadsOut(source, ctx)}`);
    return false;
  }
  let bytes: Uint8Array;
  try {
    bytes = imageBytes(path, [0, 0, ctx.env.slideWidth, ctx.env.slideHeight]);
  } catch (error) {
    if (!(error instanceof OSError || error instanceof ValueError)) throw error;
    warn(ctx, `bg_image ${JSON.stringify(source)} could not be read (${error.message})`);
    return false;
  }
  const image = addImagePart(presentation.pkg, part, bytes);
  const properties = backgroundProperties(find(root, "p:cSld")!);
  removeChildren(properties, FILL_TAGS);
  const fill = make(root.ownerDocument!, "a:blipFill", { dpi: 0, rotWithShape: 1 });
  sub(fill, "a:blip").setAttributeNS(NS.r, "r:embed", image.rId);
  sub(fill, "a:srcRect");
  sub(sub(fill, "a:stretch"), "a:fillRect");
  insert(properties, 0, fill);
  return true;
}

function backgroundProperties(data: Element): Element {
  const existing = find(data, "p:bg");
  const found = existing && find(existing, "p:bgPr");
  if (found) return found;
  if (existing) data.removeChild(existing);
  const bg = make(data.ownerDocument!, "p:bg");
  data.insertBefore(bg, find(data, "p:spTree") ?? null);
  const properties = sub(bg, "p:bgPr");
  sub(properties, "a:noFill");
  sub(properties, "a:effectLst");
  return properties;
}
