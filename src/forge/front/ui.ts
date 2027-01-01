import { addr, DECK_FILE, isLayer, layersIn, sameWhere, whereOf } from "./address.js";
import { dropSels, followSels, placeBox } from "./canvas.js";
import { drawAsk } from "./ask.ts";
import { refresh, room, showZoom } from "./chrome.ts";
import { flip, lookingBack } from "./compare.ts";
import { followPage, offered, redrawSide, showMode, showSide } from "./comments.ts";
import { onDesk, t } from "./dom.js";
import * as host from "./host.ts";
import { closeMenu } from "./menu.ts";
import { closeModal } from "./modal.ts";
import { MV_NO, say } from "./notice.ts";
import { drawOverview } from "./overview.ts";
import { settleNote } from "./page-notes.ts";
import { buildThumbs, lastList, layoutHere, markCur } from "./pages.js";
import { hintTouch, showRoom } from "./show.ts";
import { seatPanel } from "./side.ts";
import { commit } from "./text.js";
import { bring, putBack } from "./variants.ts";

export type Where = { readonly file: string; readonly layout?: string };
export type Panel = "comments" | "format" | "history";
export type Mode =
  | { readonly is: "idle" }
  | { readonly is: "pick"; readonly for: "comment" | "ask" };
type Edit = { readonly at: "edit" };
type Master = {
  readonly at: "master";
  readonly back: { readonly index: number; readonly notes: boolean };
};
type Show = {
  readonly at: "show";
  readonly from: "edit" | null;
  readonly panes: { readonly notes: boolean | null; readonly side: boolean };
};
export type View = Edit | Master | Show | { readonly at: "over"; readonly back: Edit | Show };
export type Ui = {
  readonly view: View;
  readonly side: Panel | null;
  readonly mode: Mode;
  readonly asking: boolean;
  readonly rail: boolean;
  readonly zoom: number | null;
};
export type Goal =
  | { readonly at: "edit"; readonly page?: Where; readonly lang?: string }
  | { readonly at: "master"; readonly layer?: Where; readonly lang?: string }
  | { readonly at: "over" }
  | { readonly at: "show"; readonly from: "edit" | null };

const REMEMBERED = `deck-forge-master:${location.pathname}`;
const FRAME = `deck-forge-frame:${location.pathname}`;
const STOPS = [
    0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4,
  ] as const,
  NEAR = 0.005,
  PINCH_RATE = 0.01,
  PINCH_MOST = 30;
const MARGIN = { side: 32, top: 36, bottom: 20 };
export const query = new URLSearchParams(location.search);

let base: Edit | Master | Show = { at: "show", from: null, panes: { notes: null, side: false } };
let over = false;
let side: Panel | null = null;
let lastSide: Panel = "comments";
let mode: Mode = { is: "idle" };
let asking = false;
let { rail = true, zoom = null }: { rail?: boolean; zoom?: number | null } =
  remembered(FRAME) ?? {};
let pan = { x: 0, y: 0 };

export const ui: Ui = {
  get view(): View {
    return over && base.at !== "master" ? { at: "over", back: base } : base;
  },
  get side() {
    return side;
  },
  get mode() {
    return mode;
  },
  get asking() {
    return asking;
  },
  get rail() {
    return rail;
  },
  get zoom() {
    return zoom;
  },
};
export function editing(): boolean {
  return base.at !== "show";
}
export function inMaster(): boolean {
  return base.at === "master";
}
export function onPages(): boolean {
  return !inMaster();
}
export function working(): boolean {
  return (ui.view.at === "edit" || ui.view.at === "master") && mode.is === "idle" && !lookingBack();
}
type Webkit = {
  readonly webkitFullscreenElement?: Element | null;
  readonly webkitRequestFullscreen?: () => void;
  readonly webkitExitFullscreen?: () => void;
};
const filling = () =>
  document.fullscreenElement ?? (document as Webkit).webkitFullscreenElement ?? null;
export const full = (): boolean => filling() !== null;

export function go(goal: Goal): void {
  if (goal.at === ui.view.at && goal.at !== "over") return;
  commit();
  setAsking(false);
  if (goal.at !== "edit") putBack();
  if (goal.at === "over") {
    if (!inMaster()) setOver(true);
    return;
  }
  if (goal.at === "master" && base.at !== "edit") return;
  if (over) setOver(false);
  if (goal.at === "master") enterMaster(goal.layer, goal.lang ?? host.current().lang);
  else if (base.at === "master") leaveMaster(base, goal.at === "edit" ? goal : {});
  if (goal.at === "edit" && base.at === "show") backFromShow(base);
  if (goal.at === "show" && base.at === "edit") startShow(goal.from);
}

function setOver(on: boolean): void {
  over = on;
  host.hush("over", on);
  if (on) {
    dropSels();
    enter({ is: "idle" });
  }
  document.body.classList.toggle("fe-overview", on);
  drawOverview();
  reframe();
  refresh();
}
export function closeOverview(): void {
  go(base.at === "show" ? { at: "show", from: base.from } : { at: "edit" });
}

function arrive(next: Edit | Master | Show): void {
  base = next;
  host.hush("edit", next.at !== "show");
  document.body.classList.remove("bare");
  document.body.classList.toggle("sh", next.at !== "show");
  document.body.classList.toggle("fe-master", next.at === "master");
  seatPanel(next.at !== "show");
}
function settle(): void {
  host.fit();
  placeBox();
  redrawSide();
  setTimeout(() => {
    host.fit();
    refresh();
  }, 80);
}
function relayout(): void {
  setTimeout(() => {
    host.fit();
    refresh();
  }, 60);
}

function startShow(from: "edit" | null): void {
  const panes = { notes: host.notesOpen(), side: side !== null };
  host.setNotes(false);
  closeSide();
  arrive({ at: "show", from, panes });
  host.restep();
  host.refilter();
  closeMenu();
  closeModal();
  settle();
}
function backFromShow({ panes }: Show): void {
  arrive({ at: "edit" });
  host.restep();
  host.refilter();
  if (panes.notes !== null && host.versionHasNotes()) host.setNotes(panes.notes);
  if (panes.side && !side) openSide(lastSide);
  buildThumbs();
  settle();
}

export function layerIndex(layer: Where, lang: string, otherwise = 0): number {
  const at = Array.from(layersIn(lang)).findIndex(section => sameWhere(whereOf(section), layer));
  return at < 0 ? otherwise : at;
}
function layerOfPage(): Where {
  const layout = layoutHere();
  return layout === null ? { file: DECK_FILE } : { file: DECK_FILE, layout };
}
function enterMaster(layer: Where = layerOfPage(), lang: string): void {
  const back = { index: host.current().index, notes: host.notesOpen() };
  host.setNotes(false);
  dropSels();
  enter({ is: "idle" });
  arrive({ at: "master", back });
  host.layers(true, layerIndex(layer, lang));
  if (lang !== host.current().lang) host.show(layerIndex(layer, lang), lang);
  remember();
  relayout();
}
function leaveMaster({ back }: Master, { page, lang }: { page?: Where; lang?: string }): void {
  dropSels();
  arrive({ at: "edit" });
  host.layers(false, back.index);
  if (page) turnTo(page, lang ?? host.current().lang);
  if (back.notes && host.versionHasNotes()) host.setNotes(true);
  remember();
  host.renumber();
  relayout();
}
function remember(): void {
  keep(REMEMBERED, inMaster() ? addr(whereOf(host.current().el)) : null);
}
export function rememberedLayer(): Where | null {
  return remembered(REMEMBERED);
}
export function keep(key: string, value: unknown): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {}
}
export function remembered<T>(key: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function turnTo(page: Where, lang: string): void {
  if (!isLayer(page)) bring(page.file);
  const at = host.list(lang).findIndex(section => sameWhere(whereOf(section), page)),
    now = host.current();
  if (at >= 0 && (at !== now.index || lang !== now.lang)) host.show(at, lang);
}
export function showAt(place: Where, lang: string): void {
  if (isLayer(place) === inMaster()) turnTo(place, lang);
  else go(inMaster() ? { at: "edit", page: place, lang } : { at: "master", layer: place, lang });
}
export function play(fromStart: boolean): void {
  if (inMaster()) {
    say(MV_NO);
    return;
  }
  go({ at: "show", from: "edit" });
  if (fromStart) host.show(0);
  hintTouch();
  if (!query.has("nofs")) fillScreen();
}
export function backToEdit(): void {
  go({ at: "edit" });
  if (full()) leaveScreen();
}

let staying = false,
  filled = false;
function fillScreen(): void {
  const root = document.documentElement as HTMLElement & Webkit;
  if (root.requestFullscreen) root.requestFullscreen().catch(noScreen);
  else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
  else noScreen();
}
function noScreen(): void {
  host.toast(
    matchMedia("(hover:none)").matches
      ? t(
          "这个浏览器不能全屏，把手机横过来看",
          "This browser can’t go full screen. Turn the phone sideways",
        )
      : t(
          "这个浏览器不能全屏，把窗口放大来放",
          "This browser can’t go full screen. Make the window bigger instead",
        ),
    5000,
  );
}
function leaveScreen(): void {
  const page = document as Document & Webkit;
  if (page.exitFullscreen) void page.exitFullscreen();
  else page.webkitExitFullscreen?.();
}
export function switchScreen(): void {
  staying = full();
  if (staying) leaveScreen();
  else fillScreen();
}
function onScreenChange(): void {
  const left = filled && !full();
  filled = !left && (filled || filling() === document.documentElement);
  if (left && !staying && base.at === "show" && base.from === "edit")
    over ? closeOverview() : go({ at: "edit" });
  staying = false;
  refresh();
}

const SIDE = "rv-open",
  PANELS: readonly Panel[] = ["comments", "format", "history"];
const keptSide = remembered<Panel | 1>(SIDE);
export function reopenSide(): void {
  const panel = PANELS.find(name => name === keptSide) ?? "comments";
  if (keptSide && !side && offered(panel)) openSide(panel);
}
export function openSide(panel: Panel): void {
  settleNote();
  const wasOpen = side !== null;
  side = lastSide = offered(panel) ? panel : "comments";
  keep(SIDE, side);
  if (wasOpen) return redrawSide();
  slide();
  showSide();
}
export function closeSide(): void {
  if (!side) return;
  settleNote();
  side = null;
  keep(SIDE, null);
  enter({ is: "idle" });
  slide();
  showSide();
}
export function revealSide(panel: Panel): void {
  openSide(panel);
  relayout();
}
export function flipSide(panel: Panel): void {
  if (side !== panel) return revealSide(panel);
  closeSide();
  relayout();
}
export function enter(next: Mode): void {
  if (next.is === mode.is && (next.is === "idle" || next.for === (mode as typeof next).for)) return;
  mode = next;
  host.hush("pick", next.is === "pick");
  if (next.is === "pick" && lookingBack()) flip();
  document.body.classList.toggle("rv-pick", next.is === "pick");
  showMode();
  refresh();
}
export function setAsking(on: boolean): void {
  if (on === asking) return;
  asking = on;
  enter({ is: "idle" });
  drawAsk();
  followPage();
  refresh();
}

export function toggleNotes(): void {
  host.pressNotes();
  relayout();
}
export function toggleGuides(): void {
  document.body.classList.toggle("guides");
}
export function toggleBar(): void {
  const gone = document.body.classList.toggle("bare");
  host.fit();
  host.toast(
    gone ? t("工具条藏起来了，按 H 找回来", "Controls hidden. Press H to bring them back") : "",
    gone ? 2000 : 1,
  );
}

const SLIDE_MS = 200;
let sliding = 0;
function slide(): void {
  document.body.classList.add("fe-sliding");
  clearTimeout(sliding);
  sliding = window.setTimeout(() => document.body.classList.remove("fe-sliding"), SLIDE_MS + 40);
}
export function setRail(on: boolean): void {
  rail = on;
  slide();
  frameChanged();
}
export function zoomTo(next: number | null): void {
  zoom = next === null ? null : Math.max(STOPS[0], Math.min(STOPS.at(-1)!, next));
  if (zoom === null) pan = { x: 0, y: 0 };
  frameChanged();
}
export function zoomStep(by: 1 | -1): void {
  const now = zoomNow(),
    next =
      by > 0 ? STOPS.find(stop => stop > now + NEAR) : STOPS.findLast(stop => stop < now - NEAR);
  if (next !== undefined) zoomTo(next);
}
export function zoomNow(): number {
  const { el } = host.current();
  return el.getBoundingClientRect().width / el.offsetWidth;
}
function frameChanged(): void {
  keep(FRAME, { rail, zoom });
  document.body.classList.toggle("fe-norail", !rail);
  reframe();
  refresh();
}
function reframe(): void {
  host.fit();
  showZoom();
  placeBox();
  followPage();
}
type Spot = { readonly clientX: number; readonly clientY: number };
function zoomAt(next: number, { clientX, clientY }: Spot): void {
  const { el } = host.current(),
    was = el.getBoundingClientRect(),
    to = Math.max(STOPS[0], Math.min(STOPS.at(-1)!, next)),
    grown = to / (was.width / el.offsetWidth);
  pan = {
    x: pan.x + (clientX - was.left - was.width / 2) * (1 - grown),
    y: pan.y + (clientY - was.top - was.height / 2) * (1 - grown),
  };
  zoom = to;
  frameChanged();
}
function onWheel(e: WheelEvent): void {
  if (!working() || !onDesk(e.target)) return;
  if (e.ctrlKey) {
    e.preventDefault();
    const pinched = Math.max(-PINCH_MOST, Math.min(PINCH_MOST, e.deltaY));
    return zoomAt(zoomNow() * Math.exp(-pinched * PINCH_RATE), e);
  }
  if (zoom === null && !spread()) return;
  e.preventDefault();
  pan = { x: pan.x - e.deltaX, y: pan.y - e.deltaY };
  reframe();
}
type Gesture = Event & Spot & { readonly scale: number };
let pinchedFrom = 1;
function onGesture(e: Event): void {
  if (!working() || !onDesk(e.target)) return;
  e.preventDefault();
  if (e.type === "gesturestart") pinchedFrom = zoomNow();
  else zoomAt(pinchedFrom * (e as Gesture).scale, e as Gesture);
}

type Reach = readonly [left: number, top: number, right: number, bottom: number];
function spread(): Reach | null {
  const page = host.current().el,
    parked = [...page.querySelectorAll(":scope > .b[data-off]")];
  if (!parked.length) return null;
  const home = page.getBoundingClientRect(),
    k = zoomNow(),
    [w, h] = host.deck.size as [number, number];
  const boxes = parked.map(node => node.getBoundingClientRect());
  return [
    Math.min(0, ...boxes.map(box => (box.left - home.left) / k)),
    Math.min(0, ...boxes.map(box => (box.top - home.top) / k)),
    Math.max(w, ...boxes.map(box => (box.right - home.left) / k)),
    Math.max(h, ...boxes.map(box => (box.bottom - home.top) / k)),
  ];
}
function viewport(): host.Box | null {
  if (!editing()) return showRoom();
  const { left, top, width, height } = room.getBoundingClientRect(),
    { side: gap, top: above, bottom } = MARGIN;
  const fit = {
    x: left + gap,
    y: top + above,
    w: Math.max(1, width - 2 * gap),
    h: Math.max(1, height - above - bottom),
  };
  const size = host.deck.size as [number, number],
    k = zoom ?? Math.min(fit.w / size[0], fit.h / size[1]);
  const [w, h] = size.map(side => side * k) as [number, number],
    [l, t, r, b] = spread() ?? [0, 0, ...size];
  const within = (at: number, space: number, page: number, from: number, to: number) => {
    const start = (space - page) / 2;
    return Math.max(
      -Math.max(0, start + to * k - space),
      Math.min(Math.max(0, -start - from * k), at),
    );
  };
  pan = { x: within(pan.x, fit.w, w, l, r), y: within(pan.y, fit.h, h, t, b) };
  return { x: fit.x + (fit.w - w) / 2 + pan.x, y: fit.y + (fit.h - h) / 2 + pan.y, w, h };
}
export function mountUi(): void {
  host.hang({ viewport });
  document.body.classList.toggle("fe-norail", !rail);
  document.addEventListener("wheel", onWheel, { passive: false });
  for (const kind of ["gesturestart", "gesturechange"])
    document.addEventListener(kind, onGesture, { passive: false });
  new ResizeObserver(() => working() && reframe()).observe(room);
  document.addEventListener("fullscreenchange", onScreenChange);
  document.addEventListener("deck:show", () => {
    if (!editing()) return refresh();
    const { el, lang } = host.current();
    if (pan.x || pan.y) reframe();
    followSels(whereOf(el), lang);
    if (inMaster()) remember();
    if (host.list() !== lastList) buildThumbs();
    else markCur();
    refresh();
  });
  document.addEventListener("deck:version", () => {
    if (editing()) buildThumbs();
    refresh();
  });
}
