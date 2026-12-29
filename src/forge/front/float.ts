import { commandButton, dropdown, marks } from "./buttons.ts";
import { cancelDrag, screenBox } from "./canvas.js";
import type { CommandId } from "./commands.ts";
import { boxOpen } from "./comment-box.ts";
import { el } from "./dom.js";
import { rawOf } from "./doc.js";
import { type Held, held, heldKey, type One, sortOf } from "./held.ts";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { ALIGNS, canRound, lookOf, styles } from "./looks.ts";
import { paintOfFill, paintOfText } from "./paint.ts";
import { colourNow } from "./text.js";
import { onPages, ui, working } from "./ui.ts";

type Box = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};
const GAP = 14,
  TIGHT = 9,
  EDGE = 6;
const bar: HTMLElement = el("div"),
  card: HTMLElement = el("div");
bar.id = "fe-float";
card.id = "fe-fixed";

export function mountFloat(): void {
  document.getElementById("fe")!.append(bar, card);
}

const square = (id: CommandId) => commandButton(id, "icon");
const words = (id: CommandId, text?: string) => commandButton(id, "text", text);
export function swatch(css: string): HTMLElement {
  const dot = el("i", "fe-dot");
  dot.style.background = css;
  return dot;
}
function dotted(id: CommandId, css: string): HTMLElement {
  const button = commandButton(id, "bare");
  button.append(swatch(css));
  return button;
}
export function pictureOf(node: Element): HTMLElement {
  const small = el("img", "fe-thumb") as HTMLImageElement;
  small.src = node.querySelector("img")?.src ?? "";
  small.alt = "";
  return small;
}
function picture(node: Element): HTMLElement {
  const button = commandButton("image-replace-button", "bare");
  button.append(pictureOf(node));
  return button;
}

const fillDot = (node: Element) => dotted("fill-menu", paintOfFill(rawOf(node)?.fill).css);
const lettering = () => [
  square("text-bold"),
  square("text-italic"),
  square("text-underline"),
  commandButton("text-more-menu", "icon", undefined, "fe-caret"),
  dotted("text-color-menu", paintOfText(colourNow()).css),
];
const paragraphs = (typing: boolean) => [
  words("text-add-paragraph-button"),
  words("text-del-paragraph-button", typing ? undefined : "删一条"),
];
const rows = () => [words("table-row-add-typing"), words("table-row-del-typing")];

function groupsOf(now: Held, full: boolean): HTMLElement[][] {
  switch (now.is) {
    case "nothing":
    case "locked":
      return [];
    case "kept":
      return [[]];
    case "several":
      return [
        [
          ...(full && now.nodes.every(node => sortOf(node) === "shape")
            ? [fillDot(now.nodes[0]!)]
            : []),
          dropdown("align-menu"),
        ],
      ];
    case "one":
      return groupsOfOne(now, full);
  }
}
function groupsOfOne({ node, kind, words, list, typing }: One, full: boolean): HTMLElement[][] {
  const format = full && words ? [lettering()] : [];
  if (typing)
    return [
      ...(typing === "cell" && full ? [lettering()] : format),
      [...(typing === "cell" ? rows() : paragraphs(true)), square("text-link-add")],
    ];
  if (kind === "table") return [rows(), [dropdown("align-menu")]];
  const looks = full
    ? [
        ...(kind === "shape" ? [fillDot(node)] : kind === "image" ? [picture(node)] : []),
        ...(canRound(node) ? [square("corner-menu")] : []),
      ]
    : [];
  const styled = full && (words !== null || kind === "words"),
    arrange = [dropdown("align-menu"), ...(words ? [square("text-link-add")] : [])];
  return [
    looks,
    ...(styled ? [[...styleButton(node), ...format.flat()]] : []),
    ...(list ? [paragraphs(false)] : []),
    [...(styled ? [dropdown("text-list-menu"), textAlign(node)] : []), ...arrange],
  ];
}
function styleButton(node: Element): HTMLElement[] {
  if (!Object.keys(styles()).length) return [];
  const { style, size } = lookOf(node),
    button = commandButton("text-style-menu", "bare", "", "fe-style");
  button.append(
    el("span", "", style ?? "样式"),
    el("em", "", size === undefined ? "" : `${size}`),
    icon("caret"),
  );
  return [button];
}
const textAlign = (node: Element) =>
  dropdown(
    "text-align-menu",
    ALIGNS.find(([value]) => value === lookOf(node).align)?.[1] ?? "wordsLeft",
  );
function contents(now: Held, full: boolean): Node[] {
  const groups = groupsOf(now, full).filter(group => now.is === "kept" || group.length);
  if (!groups.length) return [];
  const comment = commandButton("comment-new", "bare"),
    tail = [...(onPages() ? [comment] : []), ...(full ? [square("view-right-toggle")] : [])];
  comment.append(icon("comment"));
  if (full && groups[0]!.length) groups.push(tail);
  else groups.at(-1)!.push(...tail);
  return groups
    .filter(group => group.length)
    .flatMap((group, at) => (at ? [el("span", "fe-vr"), ...group] : group));
}

let drawn = "",
  seated = "";
export function placeFloat(): void {
  const now = held(),
    shown = working() && !boxOpen() && !cancelDrag,
    full = ui.side !== "format";
  drawCard(now, shown && full);
  const node =
    now.is === "one" || now.is === "kept" ? now.node : now.is === "several" ? now.nodes[0]! : null;
  const key =
    node &&
    shown &&
    JSON.stringify([
      heldKey(now),
      full,
      onPages(),
      now.is === "one" && [now.list, !!now.words, lookOf(now.node)],
      colourNow(),
      rawOf(node)?.fill,
      node.querySelector("img")?.src,
    ]);
  if (key && key !== drawn) {
    bar.replaceChildren(...contents(now, full));
    marks();
  }
  drawn = key || "";
  bar.hidden = !shown || !node || !bar.childNodes.length;
  if (bar.hidden) seated = "";
  else seatBar(now, now.is === "several" ? now.nodes : [node!]);
}
function seatBar(now: Held, nodes: readonly Element[]): void {
  const over = around(nodes.map(screenBox)),
    wide = bar.offsetWidth,
    typing = now.is === "one" && !!now.typing;
  const spot = JSON.stringify([over, wide, innerWidth, innerHeight]);
  if (typing && spot === seated) return;
  seated = spot;
  const reach =
    now.is === "one" && now.kind === "words"
      ? Math.min(over.width, pageBox().width * 0.57)
      : over.width;
  seat(
    bar,
    nodes,
    over,
    over.width < wide
      ? Math.max(over.left - 16, over.left + over.width / 2 - wide / 2)
      : over.left + reach / 2 - wide / 2,
  );
}
function drawCard(now: Held, shown: boolean): void {
  card.hidden = !shown || now.is !== "locked";
  if (now.is !== "locked" || card.hidden) return;
  card.replaceChildren(
    icon("lock"),
    el("span", "", now.layout === null ? "每一页都有" : `版式「${now.layout}」里的`),
    lockedButton(now.layout),
  );
  const box = screenBox(now.node) as Box,
    room = roomBox();
  seat(
    card,
    [now.node],
    box,
    box.left + box.width / 2 > room.left + room.width / 2
      ? box.left + box.width - card.offsetWidth
      : box.left,
  );
}
export const lockedButton = (layout: string | null) =>
  commandButton("master-edit-this", "text", layout === null ? undefined : "去版式里改", "fe-main");

const boxOf = (node: Element): Box => node.getBoundingClientRect();
const pageBox = () => boxOf(host.current().el);
const roomBox = () => boxOf(document.getElementById("fe-room")!);
const grow = ({ left, top, width, height }: Box, x: number, y = x): Box => ({
  left: left - x,
  top: top - y,
  width: width + 2 * x,
  height: height + 2 * y,
});
const lap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
const covered = (at: Box, over: readonly Box[]) => over.reduce((sum, box) => sum + lap(at, box), 0);
function around(boxes: readonly Box[]): Box {
  const left = Math.min(...boxes.map(b => b.left)),
    top = Math.min(...boxes.map(b => b.top));
  return {
    left,
    top,
    width: Math.max(...boxes.map(b => b.left + b.width)) - left,
    height: Math.max(...boxes.map(b => b.top + b.height)) - top,
  };
}
function writing(within: Element = host.current().el): Box[] {
  const walk = document.createTreeWalker(within, NodeFilter.SHOW_TEXT),
    range = document.createRange(),
    found: Box[] = [];
  while (walk.nextNode()) {
    if (!walk.currentNode.textContent!.trim()) continue;
    range.selectNodeContents(walk.currentNode);
    for (const line of range.getClientRects())
      if (line.width && line.height) found.push(grow(line, 16, 4));
  }
  return found;
}

function seat(node: HTMLElement, chosen: readonly Element[], over: Box, startAt: number): void {
  const width = node.offsetWidth,
    height = node.offsetHeight,
    room = roomBox(),
    page = pageBox(),
    pageEnd = page.top + page.height;
  const own = chosen.flatMap(writing),
    solid = [
      ...writing(),
      ...[...document.querySelectorAll("#fe-banner.open")].map(banner => grow(boxOf(banner), EDGE)),
    ],
    pins = [...document.querySelectorAll("#rv-pins .rv-pin")].map(pin => grow(boxOf(pin), 8));
  const headroom = over.top - page.top - height,
    above = over.top - height - (headroom >= 8 ? Math.min(GAP, headroom / 2) : GAP),
    below = over.top + over.height + GAP,
    middle = over.top + over.height / 2 - height / 2;
  const [near, far] = slides(over, width, startAt, room.width),
    row = (lefts: readonly number[], top: number) => lefts.map(left => ({ left, top }));
  const spots = [
    ...(headroom >= 2 * TIGHT ? [] : [{ left: over.left, top: page.top - height - TIGHT }]),
    ...row(near, above),
    ...row(near, below),
    { left: over.left + over.width + GAP, top: middle },
    { left: over.left - width - GAP, top: middle },
    ...row(far, above),
    ...row(far, below),
  ];
  const straddles = ({ top }: Box) =>
    [page.top, pageEnd].some(line => top < line && top + height > line);
  const weigh = (spot: { readonly left: number; readonly top: number }) => {
    const at: Box = {
      width,
      height,
      left: clamp(spot.left, room.left + EDGE, room.left + room.width - width - EDGE),
      top: clamp(spot.top, room.top + EDGE, room.top + room.height - height - EDGE),
    };
    return {
      at,
      cost: [
        covered(at, own),
        covered(at, solid),
        straddles(at) || lap(at, grow(over, 3)) ? 1 : 0,
        covered(at, pins),
      ],
    };
  };
  const best = (among: typeof spots) =>
      among.map(weigh).reduce((least, one) => (cheaper(one.cost, least.cost) ? one : least)),
    beside = best(spots);
  const { at } =
    beside.cost[0]! > 0
      ? best([...spots, ...row(near, page.top - height - TIGHT), ...row(near, pageEnd + TIGHT)])
      : beside;
  node.style.left = `${at.left}px`;
  node.style.top = `${at.top}px`;
}
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
function cheaper(cost: readonly number[], than: readonly number[]): boolean {
  const at = cost.findIndex((value, k) => Math.abs(value - than[k]!) > 0.5);
  return at >= 0 && cost[at]! < than[at]!;
}
function slides(
  over: Box,
  width: number,
  startAt: number,
  space: number,
): [near: number[], far: number[]] {
  const low = Math.min(over.left, over.left + over.width - width),
    high = Math.max(over.left, over.left + over.width - width),
    touch = Math.min(width, over.width) / 2,
    near = [startAt],
    far: number[] = [];
  for (let step = 8; step < space; step += 8)
    for (const left of [startAt + step, startAt - step])
      if (left >= low && left <= high) near.push(left);
      else if (left + width - over.left >= touch && over.left + over.width - left >= touch)
        far.push(left);
  return [near, far];
}
