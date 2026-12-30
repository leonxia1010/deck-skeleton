import { addRef } from "./ask.ts";
import { desk, keepDesk, startOn, write } from "./comments.ts";
import { drag, meets, point, words } from "./comment-pins.ts";
import { room } from "./chrome.ts";
import { el, stage, t } from "./dom.js";
import { type Field, field } from "./fields.ts";
import { canAsk, pickWaiter } from "./handoff.ts";
import * as host from "./host.ts";
import { belowBanner, say } from "./notice.ts";
import {
  areaTarget,
  blockAt,
  blocksIn,
  onPage,
  pageBox,
  placeOf,
  type Point,
  type Rect,
  rectOf,
  type Target,
  targetOf,
} from "./place.ts";
import { callMe, me } from "./threads.js";
import { editing, ui } from "./ui.ts";

type Draft = {
  readonly target: Target;
  readonly page: string | null;
  readonly lang: string;
  text: string;
};
const APART = 9,
  MARGIN = 6,
  STEP = 16,
  SLOP = 8,
  LEAST = 12;
const box = el("div", "fe-cbox"),
  hint = el("div", "fe-hint");
let draft: Draft | null = null,
  line: Field | null = null,
  seat = "";

export const boxOpen = () => draft !== null;
export const boxTarget = () => draft?.target ?? null;
export function boxHolds(what: "words" | "composing"): boolean {
  return what === "words" ? !!draft?.text.trim() : (line?.composing() ?? false);
}

export function startBox(target: Target): void {
  closeBox();
  const { name, lang } = host.current();
  open({ target, page: name, lang, text: "" });
}
function open(next: Draft): void {
  draft = next;
  build();
  point(null);
  drawBox();
  line!.area.focus();
}
export function closeBox(): boolean {
  if (!draft) return false;
  const left = draft;
  draft = null;
  line = null;
  box.classList.remove("open");
  box.replaceChildren();
  point(null);
  if (left.text.trim())
    say(t("这句没发出去", "Not sent"), [
      t("接着写", "Keep writing"),
      () => {
        const at = host
            .list(left.lang)
            .findIndex(section => section.getAttribute("data-page") === left.page),
          now = host.current();
        if (at < 0) return;
        if (at !== now.index || left.lang !== now.lang) host.show(at, left.lang);
        open(left);
      },
    ]);
  return true;
}

export function nameField(hear: (name: string) => void): HTMLInputElement {
  const typed = el("input", "fe-name") as HTMLInputElement;
  typed.value = me();
  typed.maxLength = 40;
  typed.autocomplete = "off";
  typed.setAttribute("data-1p-ignore", "");
  typed.placeholder = t("你的名字", "Your name");
  typed.setAttribute("aria-label", typed.placeholder);
  typed.oninput = () => hear(typed.value);
  return typed;
}
function build(): void {
  const toAi = canAsk() && desk.sendAi,
    row = el("div", "fe-cbox-row"),
    foot = el("div", "fe-cbox-row");
  line = field(
    toAi ? "要怎么改" : t("写句留言", "Leave a note"),
    draft!.text,
    text => (draft!.text = text),
    send,
  );
  if (toAi) row.append(el("span", "fe-at", "@AI"));
  row.append(line.area);
  if (canAsk()) {
    const label = el("label", "fe-check"),
      tick = el("input") as HTMLInputElement;
    tick.type = "checkbox";
    tick.checked = toAi;
    tick.onchange = () => {
      desk.sendAi = tick.checked;
      keepDesk();
      build();
      line!.area.focus();
    };
    label.append(tick, "发给 AI");
    foot.append(label);
  }
  if (host.deck.review) {
    const typed = nameField(callMe);
    typed.onkeydown = e => {
      if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      line!.area.focus();
    };
    foot.append(typed);
  }
  foot.append(el("span", "fe-gap"), line.send);
  box.replaceChildren(row, foot);
}
function send(text: string, at: HTMLElement): void {
  const post = (to: "ai" | "people", waiter?: string) => {
    if (!draft) return;
    const { target } = draft;
    draft.text = "";
    closeBox();
    write(target, text, to, waiter);
  };
  if (canAsk() && desk.sendAi) pickWaiter(at, waiter => post("ai", waiter));
  else post("people");
}

export function postDraft(): void {
  if (draft?.text.trim()) send(draft.text.trim(), box);
}

export function drawBox(): void {
  const { name, lang } = host.current();
  if (
    draft &&
    (draft.page !== name || draft.lang !== lang || ui.view.at === "over" || ui.view.at === "master")
  )
    closeBox();
  box.classList.toggle("open", draft !== null);
  hint.classList.toggle("open", ui.mode.is === "pick");
  if (ui.mode.is === "pick")
    hint.textContent =
      ui.mode.for === "ask"
        ? "点一样东西"
        : t(
            "点一处，拖一个框，或按回车批注整页",
            "Click a spot, drag a box, or press Enter for the whole slide",
          );
  seat = "";
  placeBox();
}
const lap = (a: Rect, b: Rect) =>
  meets(a, b)
    ? (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
      (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
    : 0;
const covers = (rect: Rect, all: readonly Rect[]) =>
  all.reduce((sum, other) => sum + lap(rect, other), 0);
export function placeBox(): void {
  const page = pageBox(),
    frame = editing()
      ? rectOf(room)
      : {
          x: 0,
          y: 0,
          w: ui.side
            ? document.getElementById("rv")!.getBoundingClientRect().left || innerWidth
            : innerWidth,
          h: innerHeight,
        };
  hint.style.left = `${frame.x + frame.w / 2}px`;
  hint.style.top = `${Math.max(frame.y + 10, belowBanner())}px`;
  if (!draft) return;
  const [width] = host.deck.size,
    b = placeOf(draft.target) ?? {
      x: page.x + (width - 40) * page.k,
      y: page.y + 24 * page.k,
      w: 0,
      h: 0,
    },
    now = [b.x, b.y, b.w, b.h, frame.x, frame.y, frame.w, frame.h].join();
  if (now === seat) return;
  seat = now;
  const w = box.offsetWidth,
    h = box.offsetHeight,
    text = words(),
    pictures = [
      ...host.current().el.querySelectorAll("img, [data-kind=image], [data-kind=chart]"),
    ].map(rectOf);
  const below = b.y + b.h + APART,
    above = b.y - h - APART,
    right = b.x + b.w - w,
    spots: Point[] = [
      { x: right, y: below },
      { x: right, y: above },
      { x: b.x + b.w + APART, y: b.y },
      { x: b.x - w - APART, y: b.y },
    ];
  for (let x = right - STEP; x > b.x; x -= STEP) spots.push({ x, y: below }, { x, y: above });
  for (let y = b.y + STEP; y < b.y + b.h; y += STEP)
    spots.push({ x: b.x + b.w + APART, y }, { x: b.x - w - APART, y });
  const within = (at: number, from: number, room: number, size: number) =>
    Math.max(from + MARGIN, Math.min(at, from + room - size - MARGIN));
  const best = spots
    .map(({ x, y }): Rect => ({
      x: within(x, frame.x, frame.w, w),
      y: within(y, frame.y, frame.h, h),
      w,
      h,
    }))
    .map(rect => ({
      rect,
      cost: 100 * lap(rect, b) + 2 * covers(rect, text) + covers(rect, pictures),
    }))
    .reduce((least, one) => (one.cost < least.cost - 1 ? one : least));
  box.style.left = `${best.rect.x}px`;
  box.style.top = `${best.rect.y}px`;
}

type Drag = {
  readonly from: Point;
  readonly x: number;
  readonly y: number;
  readonly node: Element;
  area: Rect | null;
};
let held: Drag | null = null;
const picking = () => (ui.mode.is === "pick" ? ui.mode.for : null);

function onDown(e: MouseEvent): void {
  const { el } = host.current(),
    node = e.target as Element;
  if (!picking() || e.button || !el.contains(node)) return;
  e.preventDefault();
  e.stopPropagation();
  held = { from: onPage(e), x: e.clientX, y: e.clientY, node, area: null };
}
function onMove(e: MouseEvent): void {
  if (!held || picking() !== "comment") return;
  if (!held.area && Math.abs(e.clientX - held.x) + Math.abs(e.clientY - held.y) < SLOP) return;
  const { el } = host.current(),
    to = onPage(e),
    within = (v: number, most: number) => Math.max(0, Math.min(most, v));
  const x = within(Math.min(held.from.x, to.x), el.offsetWidth),
    y = within(Math.min(held.from.y, to.y), el.offsetHeight);
  held.area = {
    x,
    y,
    w: within(Math.max(held.from.x, to.x), el.offsetWidth) - x,
    h: within(Math.max(held.from.y, to.y), el.offsetHeight) - y,
  };
  point(null);
  const { x: left, y: top, k } = pageBox();
  drag({ x: left + x * k, y: top + y * k, w: held.area.w * k, h: held.area.h * k });
}
function onUp(): void {
  if (!held) return;
  const { area, node, from } = held,
    block = blockAt(node),
    why = picking();
  held = null;
  drag(null);
  if (!why) return;
  if (why === "ask") {
    if (block) addRef(block);
  } else if (area) {
    if (area.w > LEAST && area.h > LEAST) startOn(areaTarget(area, blocksIn(area)));
  } else startOn(block ? targetOf(node) : { kind: "page", pin: from });
}
export function mountBox(): void {
  document.body.append(box, hint);
  box.addEventListener("touchstart", (e: Event) => e.stopPropagation(), { passive: true });
  stage!.addEventListener("mouseover", e => {
    if (picking() && !held?.area) point(blockAt(e.target as Element));
  });
  stage!.addEventListener("mousedown", onDown, true);
  addEventListener("mousemove", onMove, true);
  addEventListener("mouseup", onUp, true);
  stage!.addEventListener(
    "click",
    e => {
      if (!picking()) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  document.addEventListener("mousedown", e => {
    if (!draft || box.contains(e.target as Node) || (e.target as Element).closest("#fe-pop"))
      return;
    if (!draft.text.trim()) closeBox();
  });
}
