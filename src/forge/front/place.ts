import { picked } from "./canvas.js";
import { norm, t } from "./dom.js";
import * as host from "./host.ts";
import { ANCHORED, find, pathOf, snippet } from "./threads.js";

export type To = "ai" | "people";
export type Said = { by: string; ts: string; text: string };
export type Point = { readonly x: number; readonly y: number };
export type Rect = Point & { readonly w: number; readonly h: number };
export type Target = {
  readonly kind: "el" | "area" | "page" | "deck";
  readonly quote?: string;
  readonly at?: host.Anchor | undefined;
  readonly selector?: string;
  readonly area?: Rect & { readonly W: number; readonly H: number };
  readonly blocks?: readonly string[];
  readonly pin?: Point;
  readonly chart?: true;
};
export type Thread = Omit<Target, "quote"> & {
  readonly id: string;
  readonly lang: string;
  readonly variant?: number;
  readonly waits?: string;
  readonly quote: string;
  readonly msgs: Said[];
  to?: To;
  resolved?: boolean;
};

const SPOT = 40;
export const NAMED: Readonly<Record<string, readonly [string, string]>> = {
  image: ["图片", "Image"],
  html: ["网页块", "Web block"],
  chart: ["图表", "Chart"],
  table: ["表格", "Table"],
  line: ["线", "Line"],
  keep: ["原件", "Original"],
};
const kindName = (kind: string | null) => (kind && NAMED[kind] ? t(...NAMED[kind]!) : "");

export function pageBox(): Point & { k: number } {
  const { el } = host.current(),
    { left, top, width } = el.getBoundingClientRect();
  return { x: left, y: top, k: width / el.offsetWidth || 1 };
}
export function onPage({ clientX, clientY }: MouseEvent): Point {
  const { x, y, k } = pageBox();
  return { x: Math.round((clientX - x) / k), y: Math.round((clientY - y) / k) };
}
function onScreen(a: Rect): Rect {
  const { x, y, k } = pageBox();
  return { x: x + a.x * k, y: y + a.y * k, w: a.w * k, h: a.h * k };
}
export function rectOf(node: Element): Rect {
  const { left, top, width, height } = node.getBoundingClientRect();
  return { x: left, y: top, w: width, h: height };
}
export function union(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map(r => r.x)),
    y = Math.min(...rects.map(r => r.y));
  return {
    x,
    y,
    w: Math.max(...rects.map(r => r.x + r.w)) - x,
    h: Math.max(...rects.map(r => r.y + r.h)) - y,
  };
}

export const chosen = () => picked() as unknown as Element[];
export function blockAt(node: Element | null): Element | null {
  const { el } = host.current();
  return node && node !== el && el.contains(node) ? (node.closest(ANCHORED) ?? node) : null;
}
function said(block: Element, words?: string): string {
  const still = host.stillOf(block),
    bare = (text: string) => text.replace(/\s|…$/g, "");
  return words !== undefined &&
    (still === block || bare(still.textContent ?? "").includes(bare(words)))
    ? words
    : snippet(still);
}
export function targetOf(node: Element | null, quote?: string): Target {
  const { el } = host.current(),
    block = blockAt(node);
  if (!block) return { kind: "page" };
  if (!block.matches(ANCHORED))
    return { kind: "el", selector: pathOf(block, el), quote: said(block, quote) };
  const chart = block.getAttribute("data-kind") === "chart";
  return {
    kind: "el",
    at: host.anchorOf(block),
    quote: chart ? "" : said(block, quote),
    ...(chart ? { chart: true } : {}),
  };
}
export function areaTarget(area: Rect, blocks: readonly Element[] = []): Target {
  const { el } = host.current(),
    ids = blocks.map(block => block.getAttribute("data-id")!);
  return {
    kind: "area",
    area: { ...area, W: el.offsetWidth, H: el.offsetHeight },
    ...(ids.length ? { blocks: ids, quote: `块 ${ids.join("、")}` } : {}),
  };
}
export function blocksIn(area: Rect): Element[] {
  const { x, y, k } = pageBox(),
    inside = [...host.current().el.querySelectorAll(".b[data-id]:not([data-master])")].filter(
      block => {
        const r = rectOf(block),
          left = (r.x - x) / k,
          top = (r.y - y) / k;
        return (
          left >= area.x &&
          top >= area.y &&
          left + r.w / k <= area.x + area.w &&
          top + r.h / k <= area.y + area.h
        );
      },
    );
  return inside.filter(block => !inside.some(other => other !== block && other.contains(block)));
}
export function targetOfAll(blocks: readonly Element[]): Target {
  if (blocks.length < 2) return targetOf(blocks[0] ?? null);
  const { x, y, k } = pageBox(),
    all = union(blocks.map(rectOf));
  return areaTarget(
    {
      x: Math.round((all.x - x) / k),
      y: Math.round((all.y - y) / k),
      w: Math.round(all.w / k),
      h: Math.round(all.h / k),
    },
    blocks,
  );
}

export function placeOf(target: Target): Rect | null {
  if (target.area) return onScreen(target.area);
  if (target.kind === "page")
    return target.pin
      ? onScreen({ x: target.pin.x - SPOT / 2, y: target.pin.y - SPOT / 2, w: SPOT, h: SPOT })
      : null;
  const { el } = host.current(),
    node = target.kind === "el" ? (find(target, el) as Element | null) : null;
  return node && node !== el ? rectOf(node) : null;
}

export function nameOf(block: Element): string {
  const words = norm(host.stillOf(block).textContent ?? "");
  return kindName(block.getAttribute("data-kind")) || words || t("形状", "Shape");
}
export function whatOf(target: Target): string {
  if (target.kind === "deck") return t("整份稿子", "Whole deck");
  if (target.kind === "page")
    return target.pin ? t("页面上的一处", "A spot on the slide") : t("整页", "Whole slide");
  if (target.blocks) return t(`${target.blocks.length} 样东西`, `${target.blocks.length} things`);
  if (target.kind === "area") return t("框出来的地方", "A marked area");
  if (target.chart) return kindName("chart");
  if (target.quote && !target.quote.startsWith("<")) return target.quote;
  const node = find(target, host.current().el) as Element | null;
  return node && node !== host.current().el ? nameOf(node) : t("一个块", "A block");
}
