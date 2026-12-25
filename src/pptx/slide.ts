import type { Element } from "@xmldom/xmldom";
import { background, boxOf, label, type Layer, nonVisual, readerOf, readShape, ROOT, type Reader, type Scope, type ShapeReader, Unreadable, warnOnce } from "./layer.ts";
import { core, shapeId, SHAPES } from "./masters.ts";
import { elements, find, findAll, walk } from "./oxml.ts";
import { NS, type PartName, REL } from "./package.ts";
import { heritage, textIn } from "./placeholder.ts";
import type { Presentation } from "./presentation.ts";
import type { Block } from "./schema.ts";
import { readChart } from "./slide-chart.ts";
import { moved, transitionIn } from "./slide-motion.ts";
import { readTable } from "./slide-table.ts";
import type { Theme } from "./theme.ts";

const PAGE_IMAGES = "assets/pages";
export type Slide = Readonly<{ layout: PartName; hidden: boolean; master: boolean; title: string | null; notes: string; transition: string | null }> & Omit<Layer, "bgImage" | "pageNumber">;

const NEW_CHART = "http://schemas.microsoft.com/office/drawing/2014/chartex";
const MEDIA: Readonly<Record<string, string>> = { videoFile: "视频", audioFile: "声音", wavAudioFile: "声音", quickTimeFile: "视频" };
const MISSING = { st: "12pt, #666666", alignment: "center", v_alignment: "center", stroke: "#999999", line_width: 0.75, dash: "dashed", for: ["internal"] };

export function slideParts(presentation: Presentation): (PartName | undefined)[] {
  const rels = presentation.pkg.rels(presentation.part);
  return findAll(presentation.slideIdList(), "p:sldId").map(entry => rels.find(({ id }) => id === entry.getAttributeNS(NS.r, "id"))?.target as PartName | undefined);
}

export function readSlide(presentation: Presentation, part: PartName, where: string, themeFor: (master?: PartName) => Theme): Slide {
  const pkg = presentation.pkg;
  const root = pkg.xml(part).documentElement!;
  const layout = pkg.related(part, REL.slideLayout)[0]!, master = pkg.related(layout, REL.slideMaster)[0]!;
  const titles: string[] = [];
  const used = new Set<string>();
  const read: ShapeReader = (element, scope, reader) => {
    const shape = core(element);
    if (!nonVisual(shape).placeholder || !["sp", "pic"].includes(shape.localName ?? "")) return pageShape(element, scope, reader, used);
    if (nonVisual(shape).hidden || (shape.localName === "sp" && !textIn(shape))) return [];
    const from = heritage(presentation, layout, master, shape);
    if (from.kind === "title") titles.push(textIn(shape));
    return pageShape(from.shape, scope, { ...reader, textStyles: [from.style, ...reader.textStyles.slice(1)] }, used);
  };
  const overriding = find(root, "p:clrMapOvr"), colors = overriding && find(overriding, "a:overrideClrMapping");
  const reader: Reader = { ...readerOf(presentation, master, themeFor(master), { read, imageDir: PAGE_IMAGES, minor: themeFor().fonts.minor }), ...(colors ? { clrMap: colors, local: true } : {}) };
  const scope: Scope = { part, where, frame: ROOT, groupFill: undefined };
  const ground = [part, ...(colors ? [layout, master] : [])].reduce<ReturnType<typeof background>>((found, from) => found ?? background(pkg.xml(from).documentElement!, { ...scope, part: from }, reader), null);
  if (colors) reader.warnings.push(`${where}把主题色换了用法（多半是深浅对调），这一页的颜色写成了定死的颜色，母版和版式上的东西没跟着换`);
  const say = (message: string) => warnOnce(reader, `${where}：${message}`);
  const drawn = elements(find(find(root, "p:cSld")!, "p:spTree")!).filter(element => SHAPES.has(element.localName ?? "")).map(element => ({ id: shapeId(element), name: nonVisual(core(element)).name, shape: core(element), blocks: read(element, scope, reader) }));
  const blocks = moved(root, drawn, say);
  return {
    layout,
    hidden: root.getAttribute("show") === "0",
    master: root.getAttribute("showMasterSp") !== "0",
    title: titles[0] ?? null,
    bg: ground !== null && "paint" in ground ? ground.paint : null,
    blocks: ground !== null && "image" in ground ? [backdrop(ground.image, presentation, reader, where), ...blocks] : blocks,
    notes: notesOf(presentation.notes({ part, root })),
    transition: transitionIn(root, say),
    images: reader.images,
    kept: reader.kept,
    warnings: reader.warnings,
  };
}

function backdrop(image: string, presentation: Presentation, reader: Reader, where: string): Block {
  reader.warnings.push(`${where}的底图搬成了一张铺满整页的图片，会盖住母版和版式上的东西`);
  return { id: "bg", image, bbox: [0, 0, ...presentation.slideSize().map(size => size * ROOT.sx)] };
}

function pageShape(element: Element, scope: Scope, reader: Reader, used: Set<string>): Block[] {
  const shape = core(element);
  const { name, hidden } = nonVisual(shape);
  if (hidden) return [];
  const id = shapeId(element);
  const fresh = () => {
    let key = `b${id}`;
    for (let k = 2; used.has(key); k += 1) key = `b${id}_${k}`;
    used.add(key);
    return key;
  };
  try {
    const blocks = drawnFrom(element, scope, reader).map(block => tidy({ id: fresh(), ...block }));
    unsaid(shape, label(shape, scope), reader);
    return blocks;
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    reader.kept.push({ id, name: name || error.message, why: error.message });
    return [{ id: fresh(), rect: `${error.message}${name ? `「${name}」` : ""}没搬过来`, bbox: boxOf(shape, scope), ...MISSING }].map(tidy);
  }
}

function drawnFrom(element: Element, scope: Scope, reader: Reader): Block[] {
  const frame = core(element);
  const data = frame.localName === "graphicFrame" ? frame.getElementsByTagNameNS(NS.a, "graphicData")[0] : undefined;
  if (data?.getAttribute("uri") === NEW_CHART) throw new Unreadable("新式图表（瀑布图、漏斗图这一类）");
  const table = data && find(data, "a:tbl");
  if (table) return readTable(frame, table, scope, reader);
  return data && find(data, "c:chart") ? readChart(frame, scope, reader) : readShape(element, scope, reader);
}

function unsaid(shape: Element, where: string, reader: Reader): void {
  const info = elements(shape)[0];
  if (!info) return;
  const media = [...walk(info)].find(node => MEDIA[node.localName ?? ""]);
  if (media) warnOnce(reader, `${where}是${MEDIA[media.localName!]}，只搬了封面图`);
  const properties = find(info, "p:cNvPr"), link = properties && find(properties, "a:hlinkClick");
  if (link && !link.getAttribute("action")?.includes("media")) warnOnce(reader, `${where}点了会跳转，跳转没搬`);
}

function tidy(block: Block): Block {
  return Array.isArray(block.bbox) ? { ...block, bbox: block.bbox.map(value => Math.round(Number(value) * 100) / 100) } : block;
}

function notesOf(root: Element | undefined): string {
  const body = root && [...walk(root)].find(node => node.localName === "sp" && find(find(elements(node)[0]!, "p:nvPr")!, "p:ph")?.getAttribute("type") === "body");
  const text = body && find(body, "p:txBody");
  const lines = (text ? findAll(text, "a:p") : []).map(paragraph => elements(paragraph).map(part => (part.localName === "br" ? "\n" : (find(part, "a:t")?.textContent ?? ""))).join(""));
  return lines.join("\n").trim();
}
