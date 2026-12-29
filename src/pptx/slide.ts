import type { Element } from "@xmldom/xmldom";
import {
  background,
  boxOf,
  label,
  type Layer,
  LINES,
  lose,
  nonVisual,
  notes,
  readerOf,
  readShape,
  ROOT,
  type Reader,
  type Scope,
  seenOn,
  type ShapeReader,
  Unreadable,
  unseen,
  warnOnce,
} from "./layer.ts";
import { core, shapeId, SHAPES } from "./masters.ts";
import { elements, find, findAll, walk } from "./oxml.ts";
import { NS, type PartName, REL } from "./package.ts";
import { heritage, textIn } from "./placeholder.ts";
import type { Presentation } from "./presentation.ts";
import type { Block } from "./schema.ts";
import { readChart } from "./slide-chart.ts";
import { moved, type Origin, paired, transitionIn } from "./slide-motion.ts";
import { readTable } from "./slide-table.ts";
import type { Theme } from "./theme.ts";
import { isVisible, PAGE, unread, unreadShape } from "./unread.ts";

const PAGE_IMAGES = "assets/pages";
export type Slide = Readonly<{
  layout: PartName;
  hidden: boolean;
  master: boolean;
  title: string | null;
  notes: string;
  transition: string | null;
}> &
  Omit<Layer, "bgImage" | "pageNumber">;

export type Names = Readonly<{ used: Set<string>; origins: Map<string, Origin> }>;

const NEW_CHART = "http://schemas.microsoft.com/office/drawing/2014/chartex";
const MEDIA: Readonly<Record<string, string>> = {
  videoFile: "视频",
  audioFile: "声音",
  wavAudioFile: "声音",
  quickTimeFile: "视频",
};
const MISSING = {
  st: "12pt, #666666",
  alignment: "center",
  v_alignment: "center",
  stroke: "#999999",
  line_width: 0.75,
  dash: "dashed",
  for: ["internal"],
};

export function slideParts(presentation: Presentation): (PartName | undefined)[] {
  const rels = presentation.pkg.rels(presentation.part);
  return findAll(presentation.slideIdList(), "p:sldId").map(
    entry =>
      rels.find(({ id }) => id === entry.getAttributeNS(NS.r, "id"))?.target as
        | PartName
        | undefined,
  );
}

export function readSlide(
  presentation: Presentation,
  part: PartName,
  where: string,
  themeFor: (master?: PartName) => Theme,
  names: Names,
): Slide {
  const pkg = presentation.pkg;
  const root = pkg.xml(part).documentElement!;
  const layout = pkg.related(part, REL.slideLayout)[0]!,
    master = pkg.related(layout, REL.slideMaster)[0]!;
  const titles: string[] = [];
  const read: ShapeReader = (element, scope, reader) => {
    const shape = core(element);
    if (!nonVisual(shape).placeholder || !["sp", "pic"].includes(shape.localName ?? ""))
      return pageShape(element, scope, reader, names);
    if (nonVisual(shape).hidden) return [];
    const from = heritage(presentation, layout, master, shape);
    if (shape.localName === "sp" && !textIn(shape)) {
      if (isVisible(find(from.shape, "p:spPr")))
        warnOnce(reader, `${label(shape, scope)}是没写字的占位符，它的底色和边线没搬`);
      return [];
    }
    if (from.kind === "title") titles.push(textIn(shape));
    return pageShape(
      from.shape,
      scope,
      { ...reader, textStyles: [from.style, ...reader.textStyles.slice(1)] },
      names,
    );
  };
  const usual = seenOn(
    readerOf(presentation, master, themeFor(master), {
      read,
      imageDir: PAGE_IMAGES,
      minor: themeFor().fonts.minor,
    }),
    pkg.xml(layout).documentElement!,
  );
  const swapped = seenOn(usual, root),
    own = swapped !== usual,
    reader: Reader = own ? { ...swapped, local: true } : usual;
  const scope: Scope = { part, where, frame: ROOT, groupFill: undefined };
  const ground = [part, ...(own ? [layout, master] : [])].reduce<ReturnType<typeof background>>(
    (found, from) =>
      found ?? background(pkg.xml(from).documentElement!, { ...scope, part: from }, reader),
    null,
  );
  if (own)
    reader.warnings.push(
      `${where}把主题色换了用法（多半是深浅对调），这一页的颜色写成了定死的颜色，母版和版式上的东西没跟着换`,
    );
  const say = (message: string) => warnOnce(reader, `${where}：${message}`);
  if (pkg.rels(part).some(({ type }) => type.endsWith("/themeOverride")))
    say("这一页自己换过一套主题色，没搬，颜色照整份稿子的");
  const drawn = elements(find(find(root, "p:cSld")!, "p:spTree")!)
    .filter(element => SHAPES.has(element.localName ?? ""))
    .map(element => ({
      id: shapeId(element),
      name: nonVisual(core(element)).name,
      shape: core(element),
      blocks: read(element, scope, reader),
    }));
  lose(reader, where, [...unread([root], PAGE), ...unseen(root)]);
  const blocks = moved(root, drawn, say),
    transition = transitionIn(root, say);
  return {
    layout,
    hidden: root.getAttribute("show") === "0",
    master: root.getAttribute("showMasterSp") !== "0",
    title: titles[0] ?? null,
    bg: ground !== null && "paint" in ground ? ground.paint : null,
    blocks:
      ground !== null && "image" in ground
        ? [backdrop(ground.image, presentation, reader, where, names), ...blocks]
        : blocks,
    notes: notesOf(presentation.notes({ part, root })),
    transition,
    images: reader.images,
    kept: reader.kept,
    warnings: notes(reader),
  };
}

export function morphed(slides: readonly Slide[], { origins }: Names): Slide[] {
  let shown: Slide | undefined;
  return slides.map((slide, k) => {
    const now =
      shown && slide.transition === "morph"
        ? linked(shown, slide, `第 ${k + 1} 页`, origins)
        : slide;
    if (!shown || !slide.hidden) shown = now;
    return now;
  });
}

function linked(before: Slide, slide: Slide, where: string, origins: Names["origins"]): Slide {
  const { blocks, left, fresh } = paired(before.blocks, slide.blocks, origins);
  const said = (side: readonly Origin[]) =>
    side.map(({ name }) => `「${name || "没有名字的一块"}」`).join("、");
  if (!left.length || !fresh.length) return { ...slide, blocks };
  return {
    ...slide,
    blocks,
    warnings: [
      ...slide.warnings,
      `${where}是平滑切换，这几块和上一页对不上号，会淡出淡入：上一页的${said(left)}，这一页的${said(fresh)}。想让哪两块连着动，把它们的 id 写成一样`,
    ],
  };
}

function named({ used, origins }: Names, base: string, origin: Origin): string {
  let id = base;
  for (let k = 2; used.has(id); k += 1) id = `${base}_${k}`;
  used.add(id);
  origins.set(id, origin);
  return id;
}

function kindOf(shape: Element): string {
  const properties = find(shape, "p:spPr"),
    preset = properties && find(properties, "a:prstGeom")?.getAttribute("prst");
  if (shape.localName === "graphicFrame")
    return (
      shape.getElementsByTagNameNS(NS.a, "graphicData")[0]?.getAttribute("uri") ?? "graphicFrame"
    );
  if (shape.localName !== "sp" && shape.localName !== "cxnSp") return shape.localName!;
  return preset && LINES.has(preset)
    ? "line"
    : preset || (properties && find(properties, "a:custGeom") ? "custom" : "rect");
}

function backdrop(
  image: string,
  presentation: Presentation,
  reader: Reader,
  where: string,
  names: Names,
): Block {
  reader.warnings.push(`${where}的底图搬成了一张铺满整页的图片，会盖住母版和版式上的东西`);
  return {
    id: named(names, "bg", { name: "底图", kind: "backdrop" }),
    image,
    bbox: [0, 0, ...presentation.slideSize().map(size => size * ROOT.sx)],
  };
}

function pageShape(element: Element, scope: Scope, reader: Reader, names: Names): Block[] {
  const shape = core(element);
  const { name, hidden } = nonVisual(shape);
  if (hidden) return [];
  const id = shapeId(element),
    origin: Origin = { name, kind: kindOf(shape) };
  const stamped = (block: Block): Block =>
    tidy(block.id === undefined ? { id: named(names, `b${id}`, origin), ...block } : block);
  try {
    const blocks = drawnFrom(element, scope, reader).map(stamped);
    unsaid(shape, label(shape, scope), reader);
    return blocks;
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    reader.kept.push({ id, name: name || error.message, why: error.message });
    return [
      {
        rect: `${error.message}${name ? `「${name}」` : ""}没搬过来`,
        bbox: boxOf(shape, scope),
        ...MISSING,
      },
    ].map(stamped);
  }
}

function drawnFrom(element: Element, scope: Scope, reader: Reader): Block[] {
  const frame = core(element);
  const data =
    frame.localName === "graphicFrame"
      ? frame.getElementsByTagNameNS(NS.a, "graphicData")[0]
      : undefined;
  if (data?.getAttribute("uri") === NEW_CHART)
    throw new Unreadable("新式图表（瀑布图、漏斗图这一类）");
  const table = data && find(data, "a:tbl"),
    chart = data && find(data, "c:chart");
  if (!table && !chart) return readShape(element, scope, reader);
  const blocks = table ? readTable(frame, table, scope, reader) : readChart(frame, scope, reader);
  lose(reader, label(frame, scope), unreadShape(frame));
  return blocks;
}

function unsaid(shape: Element, where: string, reader: Reader): void {
  const info = elements(shape)[0];
  if (!info) return;
  const media = [...walk(info)].find(node => MEDIA[node.localName ?? ""]);
  if (media) warnOnce(reader, `${where}是${MEDIA[media.localName!]}，只搬了封面图`);
  const properties = find(info, "p:cNvPr"),
    link = properties && find(properties, "a:hlinkClick");
  if (link && !link.getAttribute("action")?.includes("media"))
    warnOnce(reader, `${where}点了会跳转，跳转没搬`);
}

function tidy(block: Block): Block {
  return Array.isArray(block.bbox)
    ? { ...block, bbox: block.bbox.map(value => Math.round(Number(value) * 100) / 100) }
    : block;
}

function notesOf(root: Element | undefined): string {
  const body =
    root &&
    [...walk(root)].find(
      node =>
        node.localName === "sp" &&
        find(find(elements(node)[0]!, "p:nvPr")!, "p:ph")?.getAttribute("type") === "body",
    );
  const text = body && find(body, "p:txBody");
  const lines = (text ? findAll(text, "a:p") : []).map(paragraph =>
    elements(paragraph)
      .map(part => (part.localName === "br" ? "\n" : (find(part, "a:t")?.textContent ?? "")))
      .join(""),
  );
  return lines.join("\n").trim();
}
