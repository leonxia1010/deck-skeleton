import { askHolds, drawAsk } from "./ask.ts";
import { select } from "./canvas.js";
import { boxHolds, closeBox, drawBox, mountBox, placeBox, startBox } from "./comment-box.ts";
import { listHolds, seatList } from "./comment-list.ts";
import { drawPins, heat, mountPins, pinsOn, point } from "./comment-pins.ts";
import { isNewPage } from "./doc.js";
import { el, t } from "./dom.js";
import { canAsk, handOver, stuckNow, turnOf, waiters } from "./handoff.ts";
import * as host from "./host.ts";
import { watch } from "./live.js";
import { MV_NO, say } from "./notice.ts";
import { chosen, type Said, type Target, targetOf, targetOfAll, type Thread, type To } from "./place.ts";
import { drawSide, panel, seatPanel } from "./side.ts";
import { addThread, byId, changed, closed, drop, each, flush, forAi, fresh, load, look, me, newId, refreshWhere, reply, save, served, toMd } from "./threads.js";
import { closeSide, editing, enter, inMaster, openSide, revealSide, toggleSide, ui } from "./ui.ts";

type Desk = { tab: To | null; page: boolean; resolved: boolean; open: string | null; sendAi: boolean; replies: Record<string, string>; whole: string };
type Hit = { readonly th: Thread; readonly page: string };
const DESK = `deck-forge-desk:${location.pathname}`;
export const desk: Desk = { tab: null, page: false, resolved: false, open: null, sendAi: true, replies: {}, whole: "" };
try {
  Object.assign(desk, JSON.parse(sessionStorage.getItem(DESK) ?? "{}"));
} catch {}
export function keepDesk(): void {
  try {
    sessionStorage.setItem(DESK, JSON.stringify(desk));
  } catch {}
}

export const hitOf = (id: string | null) => (id === null ? null : (byId(id) as Hit | null));
export function tabNow(): To {
  if (desk.tab) return desk.tab;
  let some = false;
  each((thread: Thread) => void (some ||= forAi(thread) && !closed(thread)));
  return some || canAsk() ? "ai" : "people";
}
export function tabOf(thread: Thread): To {
  return forAi(thread) ? "ai" : "people";
}

function drawPage(): void {
  drawPins();
  drawBox();
  drawAsk();
}
export function redraw(): void {
  if (ui.side === "comments") drawSide();
  drawPage();
}
export function redrawSide(): void {
  if (ui.side) drawSide();
}
export function followPage(): void {
  drawPins();
  placeBox();
}
export function offered(panel: string): boolean {
  return panel === "comments" || (!host.isPresenter && (panel === "history" || editing()));
}
export function showSide(): void {
  panel.classList.toggle("open", !!ui.side);
  document.body.classList.toggle("rv-open", !!ui.side);
  host.fit();
  try {
    sessionStorage.setItem("rv-open", ui.side ? "1" : "");
  } catch {}
  redrawSide();
  drawPage();
  if (ui.side) document.dispatchEvent(new CustomEvent("deck:panel", { detail: "rv" }));
}
export function showMode(): void {
  point(null);
  if (ui.mode.is === "pick") closeBox();
  redraw();
}

export function busyTyping(): boolean {
  return boxHolds("composing") || listHolds("composing");
}
export function typed(): boolean {
  return boxHolds("words") || listHolds("words") || askHolds();
}

export function resolvedShown(): boolean {
  return desk.resolved;
}
export function showResolvedToo(on: boolean): void {
  desk.resolved = on;
  keepDesk();
  redraw();
}
export function showTab(tab: To, open: string | null = null): void {
  desk.tab = tab;
  desk.open = open;
  keepDesk();
  if (ui.side === "comments") redraw();
  else revealSide("comments");
}

export function threadOpen(): boolean {
  return ui.side === "comments" && desk.open !== null;
}
export function openThread(id: string): void {
  const hit = hitOf(id);
  if (!hit) return;
  if (inMaster()) return say(MV_NO);
  const { th, page } = hit, now = host.current();
  const at = host.list(th.lang).findIndex(section => section.getAttribute("data-page") === page);
  desk.open = null;
  if (page && at >= 0 && (page !== now.name || th.lang !== now.lang)) host.show(at, th.lang);
  look(th);
  showTab(tabOf(th), id);
  seatList(id);
}
export function closeThread(): void {
  desk.open = null;
  keepDesk();
  heat(null);
  redraw();
}

function refused(): boolean {
  if (inMaster()) {
    say(MV_NO);
    return true;
  }
  if (!isNewPage(host.current().name)) return false;
  host.toast(t("这一页是新的，还没保存。先保存（⌘S）再写批注", "This slide is new and not saved yet. Save (⌘S) before commenting"), 4000);
  return true;
}
export function startOn(target: Target): boolean {
  if (refused()) return false;
  if (ui.mode.is !== "idle") enter({ is: "idle" });
  if (editing()) select(null);
  else openSide("comments");
  startBox(target);
  return true;
}
export function newComment(): void {
  if (refused()) return;
  const { el } = host.current(), words = getSelection()!, text = String(words).trim(), from = words.anchorNode, held = from instanceof Element ? from : from?.parentElement ?? null;
  const blocks = chosen();
  if (text && held && el.contains(held)) startOn(targetOf(held, text.length > 200 ? `${text.slice(0, 200)}…` : text));
  else if (blocks.length) startOn(targetOfAll(blocks));
  else enter(ui.mode.is === "pick" && ui.mode.for === "comment" ? { is: "idle" } : { is: "pick", for: "comment" });
}
export function commentOnPage(): void {
  startOn({ kind: "page" });
}

const saying = (text: string): Said => ({ by: me(), ts: new Date().toISOString(), text });
export function write(target: Target, text: string, to: To, waiter?: string): Thread {
  const { name, lang } = host.current(), { quote = "", ...rest } = target;
  const thread: Thread = { id: newId(), lang, quote, msgs: [saying(text)], ...rest, to };
  addThread(thread, name);
  desk.tab = to;
  if (ui.side === "comments" && to === "people") desk.open = thread.id;
  keepDesk();
  save();
  if (to === "ai") void handOver(thread, waiter).then(ok => ok && told(thread));
  else if (ui.side !== "comments") say(t("留言写好了", "Note added"), [t("看留言", "Show"), () => openThread(thread.id)]);
  redraw();
  return thread;
}
function told({ id }: Thread): void {
  const there = waiters().length > 0;
  if (ui.side === "comments") return;
  say(there ? "交给 AI 了" : "交给 AI 了。现在没有 AI 在等", [there ? "看清单" : "叫一个来", () => showTab("ai", id)]);
}
export function answer(thread: Thread, text: string, waiter?: string): void {
  reply(thread, saying(text));
  delete desk.replies[thread.id];
  keepDesk();
  save();
  if (forAi(thread) && canAsk()) void handOver(thread, waiter);
  redraw();
}
export function giveToAi(thread: Thread, waiter?: string, again?: true): void {
  thread.to = "ai";
  desk.tab = "ai";
  keepDesk();
  save();
  void handOver(thread, waiter, again);
}
export function remove(thread: Thread): void {
  const hit = hitOf(thread.id);
  if (!hit) return;
  drop(hit);
  if (desk.open === thread.id) desk.open = null;
  keepDesk();
  heat(null);
  save();
  redraw();
  say(t("删了一串批注", "Thread deleted"), [t("放回来", "Put it back"), () => {
    addThread(thread, hit.page);
    save();
    redraw();
  }]);
}
export function keepFromAi(thread: Thread): void {
  const hit = hitOf(thread.id);
  if (!hit) return;
  const note: Thread = turnOf(thread)?.is === "waiting" ? { ...thread, id: newId() } : thread;
  if (note !== thread) {
    drop(hit);
    addThread(note, hit.page);
  }
  note.to = "people";
  desk.tab = "people";
  desk.open = note.id;
  keepDesk();
  save();
  redraw();
}

export function addMark(_kind: string, _tag: string, quote: string, node: Element | null, note: string): boolean {
  if (refused()) return false;
  write(targetOf(node, quote || undefined), note, "ai");
  return true;
}

export function copyText(text: string, done: string): void {
  const ok = () => host.toast(done, 2000);
  const byHand = () => {
    const area = el("textarea") as HTMLTextAreaElement;
    area.value = text;
    document.body.append(area);
    area.select();
    if (document.execCommand("copy")) ok();
    area.remove();
  };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, byHand);
  else byHand();
}
export function copyComments(): void {
  copyText(toMd(true), t("已复制全部批注", "All comments copied"));
}
export function panelField(): HTMLElement | null {
  const at = document.activeElement;
  return at instanceof HTMLElement && panel.contains(at) && at.matches("input,textarea,select") ? at : null;
}

function inset(): [number, number] {
  if (!ui.side) return [0, 0];
  const { width, left, top } = panel.getBoundingClientRect();
  if (!width) return [0, 0];
  if (left > 1) return [width, 0];
  const bar = document.getElementById("bar")!.getBoundingClientRect();
  return [0, document.documentElement.clientHeight - Math.min(top, bar.height ? bar.top - 8 : top)];
}
export function mount(): void {
  document.addEventListener("deck:swap", refreshWhere);
  mountPins();
  mountBox();
  seatPanel(false);
  host.addInset(inset);
  document.addEventListener("deck:panel", e => {
    if ((e as CustomEvent).detail !== "rv" && matchMedia("(max-width:640px),(max-height:500px)").matches) closeSide();
  });
  let seat = "", facts = "";
  setInterval(() => {
    const { left, top, width } = host.current().el.getBoundingClientRect(), now = [left, top, width, pinsOn()].join();
    if (now !== seat) {
      seat = now;
      followPage();
    }
    const news = `${canAsk()} ${stuckNow()}`;
    if (news === facts || busyTyping()) return;
    facts = news;
    redraw();
  }, 200);
  document.addEventListener("deck:show", () => {
    const hit = hitOf(desk.open), { name, lang } = host.current();
    if (hit?.page && (hit.page !== name || hit.th.lang !== lang)) desk.open = null;
    redrawSide();
    drawPage();
  });

  const button = el("button") as HTMLButtonElement;
  button.id = "rvb";
  Object.assign(button.dataset, { zh: "批注", en: "Comments", key: "C" });
  button.onclick = toggleSide;
  host.addToBar(button);
  host.addShortcut("C", "批注：点一处或拖一个框，写一句", "Comment: click a spot or drag a box", "V");
  load(() => {
    let was: string | null = null;
    try {
      was = sessionStorage.getItem("rv-open");
    } catch {}
    if (was && !ui.side) openSide("comments");
    else redraw();
    changed();
    if (!served) return;
    void flush(true);
    watch();
  });
}
