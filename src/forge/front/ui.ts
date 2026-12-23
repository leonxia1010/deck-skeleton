import { addr, DECK_FILE, isLayer, layersIn, sameWhere, whereOf } from "./address.js";
import { dropSels, followSels, placeBox } from "./canvas.js";
import { drawRibbon, MV_NO, refresh, say, status, top } from "./chrome.js";
import { offered, redrawSide, showMode, showSide } from "./comments.js";
import * as host from "./host.ts";
import { buildThumbs, lastList, layoutHere, left, markCur } from "./pages.js";
import { closeDlg, menu } from "./pop.js";
import { commit } from "./text.js";

export type Where = { readonly file: string; readonly layout?: string };
export type Panel = "comments" | "format" | "history";
export type Mode = { readonly is: "idle" } | { readonly is: "pick" };
type Edit = { readonly at: "edit" };
type Master = { readonly at: "master"; readonly back: { readonly index: number; readonly notes: boolean } };
type Show = { readonly at: "show"; readonly from: "edit" | null; readonly panes: { readonly notes: boolean; readonly side: boolean } };
export type View = Edit | Master | Show | { readonly at: "over"; readonly back: Edit | Show };
export type Ui = { readonly view: View; readonly side: Panel | null; readonly mode: Mode };
export type Goal =
  | { readonly at: "edit"; readonly page?: Where; readonly lang?: string }
  | { readonly at: "master"; readonly layer?: Where; readonly lang?: string }
  | { readonly at: "over"; readonly back?: "edit" }
  | { readonly at: "show"; readonly from: "edit" | null };

const REMEMBERED = `deck-forge-master:${location.pathname}`;
export const query = new URLSearchParams(location.search);

let base: Edit | Master | Show = { at: "show", from: null, panes: { notes: true, side: false } };
let side: Panel | null = null;
let lastSide: Panel = "comments";
let mode: Mode = { is: "idle" };

export const ui: Ui = {
  get view(): View {
    return base.at !== "master" && host.overviewOpen() ? { at: "over", back: base } : base;
  },
  get side() {
    return side;
  },
  get mode() {
    return mode;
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
  return (ui.view.at === "edit" || ui.view.at === "master") && mode.is === "idle";
}
type Webkit = { readonly webkitFullscreenElement?: Element | null; readonly webkitRequestFullscreen?: () => void };
export function full(): boolean {
  return !!(document.fullscreenElement ?? (document as Webkit).webkitFullscreenElement);
}

export function go(goal: Goal): void {
  if (goal.at === ui.view.at && goal.at !== "over") return;
  commit();
  if (goal.at === "over") {
    if (goal.back && base.at === "show") backFromShow(base);
    if (!inMaster() && !host.overviewOpen()) host.toggleOverview();
    return;
  }
  if (goal.at === "master" && base.at !== "edit") return;
  if (host.overviewOpen()) host.toggleOverview();
  if (goal.at === "master") enterMaster(goal.layer, goal.lang ?? host.current().lang);
  else if (base.at === "master") leaveMaster(base, goal.at === "edit" ? goal : {});
  if (goal.at === "edit" && base.at === "show") backFromShow(base);
  if (goal.at === "show" && base.at === "edit") startShow(goal.from);
}

function arrive(next: Edit | Master | Show): void {
  base = next;
  document.body.classList.toggle("sh", next.at !== "show");
  document.body.classList.toggle("sh-master", next.at === "master");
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
  menu.classList.remove("open");
  closeDlg();
  settle();
}
function backFromShow({ panes }: Show): void {
  arrive({ at: "edit" });
  host.restep();
  host.refilter();
  if (host.versionHasNotes()) host.setNotes(panes.notes);
  if (panes.side && !side) openSide(lastSide);
  buildThumbs();
  drawRibbon();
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
  try {
    if (inMaster()) sessionStorage.setItem(REMEMBERED, JSON.stringify(addr(whereOf(host.current().el))));
    else sessionStorage.removeItem(REMEMBERED);
  } catch {}
}
export function rememberedLayer(): Where | null {
  try {
    return JSON.parse(sessionStorage.getItem(REMEMBERED) ?? "null");
  } catch {
    return null;
  }
}

function turnTo(page: Where, lang: string): void {
  const at = host.list(lang).findIndex(section => sameWhere(whereOf(section), page)), now = host.current();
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
  if (query.has("nofs")) return;
  const root = document.documentElement as HTMLElement & Webkit;
  if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
  else root.webkitRequestFullscreen?.();
}
export function backToEdit(): void {
  go(ui.view.at === "over" ? { at: "over", back: "edit" } : { at: "edit" });
}

export function openSide(panel: Panel): void {
  const wasOpen = side !== null;
  side = lastSide = offered(panel) ? panel : "comments";
  if (wasOpen) redrawSide();
  else showSide();
}
export function closeSide(): void {
  if (!side) return;
  side = null;
  enter({ is: "idle" });
  showSide();
}
export function toggleSide(): void {
  if (side) closeSide();
  else openSide(lastSide);
}
export function revealSide(panel: Panel): void {
  openSide(panel);
  relayout();
}
export function flipSide(panel: Panel): void {
  if (!side) return revealSide(panel);
  closeSide();
  relayout();
}
export function openFind(): void {
  revealSide("history");
  setTimeout(() => document.querySelector<HTMLInputElement>("#rv .ed-replace input")?.focus(), 60);
}
export function enter(next: Mode): void {
  if (next.is === mode.is) return;
  mode = next;
  document.body.classList.toggle("rv-pick", next.is === "pick");
  showMode();
  if (next.is === "pick") openSide("comments");
}

export function toggleNotes(): void {
  host.setNotes(!host.notesOpen());
  relayout();
}
export function toggleGuides(): void {
  document.body.classList.toggle("guides");
}

function viewport(): host.Box | null {
  if (!editing()) return null;
  const pad = 22, notes = document.getElementById("nt"), x = left.offsetWidth + pad, y = top.offsetHeight + pad;
  const right = side ? document.getElementById("rv")!.offsetWidth : 0, below = status.offsetHeight + (notes && host.notesOpen() ? notes.offsetHeight : 0);
  return { x, y, w: innerWidth - x - right - pad, h: innerHeight - y - below - pad };
}
export function mountUi(): void {
  host.hang({ viewport });
  document.addEventListener("fullscreenchange", () => {
    if (!full() && base.at === "show" && base.from === "edit") backToEdit();
  });
  document.addEventListener("deck:show", () => {
    if (!editing()) return;
    const { el, lang } = host.current();
    followSels(whereOf(el), lang);
    if (inMaster()) remember();
    if (host.list() !== lastList) buildThumbs();
    else markCur();
    refresh();
  });
  document.addEventListener("deck:version", () => {
    if (!editing()) return;
    buildThumbs();
    refresh();
  });
}
