import type { NoteDiff } from "../note-diff.ts";
import { el, get, sectionOf, stage, t } from "./dom.js";
import { dropSels, placeBox } from "./canvas.js";
import * as host from "./host.ts";
import { when } from "./history.js";
import { icon } from "./icons.ts";
import { frameKept, restoreMenu } from "./kept.ts";
import { type Item, openMenu } from "./menu.ts";
import { drawBanner, say } from "./notice.ts";
import { HELD_RECEIVED, reopen } from "./received.ts";
import { commit, rebreak } from "./text.js";
import { inMaster, onPages, ui } from "./ui.ts";

export type Diff = {
  readonly id: string;
  readonly ts: string;
  readonly then: readonly string[];
  readonly pages: readonly string[];
  readonly other: readonly string[];
  readonly reordered: boolean;
  readonly notes: NoteDiff;
  readonly files: Readonly<Record<string, readonly string[]>>;
};
export type Drawn = {
  readonly secs: readonly string[];
  readonly look: string;
  readonly fonts: string;
  readonly web: Readonly<Record<string, string>>;
  readonly pages?: readonly string[];
};
export type Sight = {
  readonly at: string;
  readonly instead?: (error: string) => string | null;
  readonly lands?: (page: Drawn) => string | null;
  readonly shown?: () => void;
};
export type Against = {
  readonly id: string;
  readonly held: () => string;
  readonly sides: readonly [theirs: string, mine: string];
  readonly sight: () => Sight | string;
  readonly bar: (sides: HTMLElement) => HTMLElement[];
  readonly refresh: () => Promise<Against | null>;
  readonly left?: () => void;
};
type Past = {
  readonly at: string;
  readonly on: string | null;
  readonly lang: string;
  readonly node: HTMLElement;
};

const HELD = `deck-forge-compare:${location.pathname}`;
const fonts: HTMLElement = el("style");
const drawn = new Map<string, Promise<Drawn | string>>();
let against: Against | null = null,
  past: Past | null = null,
  asked = 0;

export const comparing = (): Against | null => against;
export const lookingBack = (): boolean => past !== null;
export const pageSeen = (): HTMLElement => past?.node ?? host.current().el;
function paint(): void {
  host.hush("then", past !== null);
  document.body.classList.toggle("fe-then", past !== null);
  frameKept();
  drawBanner();
  placeBox();
}
function see(next: Past | null): void {
  asked++;
  past?.node.remove();
  past = next;
  if (next) stage!.append(next.node);
  paint();
}

export const dated = (ts: string): string => when(ts).replace(/\d$/, "$& ");
const numberIn = (names: readonly string[], name: string) => names.indexOf(name) + 1;
export function pageWords(names: readonly string[]): string {
  const now = names
      .map(name => numberIn(host.pages(), name))
      .filter(Boolean)
      .sort((a, b) => a - b),
    gone = names.length - now.length;
  return [now.length ? `第 ${now.join("、")} 页` : "", gone ? `${gone} 个现在没有的页` : ""]
    .filter(Boolean)
    .join("、");
}

export async function diffWith(id: string): Promise<Diff | null> {
  const { code, body } = await get(`api/archive/compare?id=${id}`).catch(() => ({
    code: 0,
    body: { error: "本地服务停了" },
  }));
  if (code === 200) return body;
  say(body.error);
  if (code === 409 && id === held()) endCompare();
  return null;
}

function held(): string | null {
  try {
    return sessionStorage.getItem(HELD);
  } catch {
    return null;
  }
}
export function keepHeld(): void {
  try {
    if (against) sessionStorage.setItem(HELD, against.held());
    else sessionStorage.removeItem(HELD);
  } catch {}
}
export function compareTo(next: Against | null): void {
  if (against?.id !== next?.id) {
    see(null);
    drawn.clear();
  }
  against = next;
  paint();
  keepHeld();
}
export async function compareWith(id: string): Promise<void> {
  const found = await diffWith(id);
  if (found) compareTo(snapshot(found));
}
export const endCompare = (): void => compareTo(null);
export async function lookAgain(): Promise<void> {
  if (!against) return;
  const was = against,
    fresh = await was.refresh();
  if (against !== was) return;
  drawn.clear();
  against = fresh ?? was;
  drawBanner();
}

const drawnAt = (at: string): Promise<Drawn | string> =>
  get(at).then(
    ({ code, body }) => (code === 200 ? (body as Drawn) : (body.error as string)),
    () => "本地服务停了",
  );
function pageOf(page: Drawn, lang: string): HTMLElement {
  for (const [path, source] of Object.entries(page.web)) host.lendWeb(path, source);
  const node = host.apart(sectionOf(page.secs[host.deck.langs.indexOf(lang)]!) as HTMLElement);
  for (const mark of ["data-file", "data-page"]) node.removeAttribute(mark);
  node.className = "slide old";
  node.setAttribute("style", `${page.look};${node.getAttribute("style") ?? ""}`);
  fonts.textContent = page.fonts;
  return node;
}
export async function showThen(sight: Sight): Promise<void> {
  const { at, instead, lands, shown } = sight;
  if (past?.at !== at) see(null);
  const mine = ++asked;
  if (!drawn.has(at)) drawn.set(at, drawnAt(at));
  const page = await drawn.get(at)!;
  if (typeof page === "string") drawn.delete(at);
  if (mine !== asked) return;
  const why = typeof page === "string" ? page : null,
    reason = why === null ? null : (instead?.(why) ?? null);
  if (why !== null && reason === null) return say(why);
  const spot = typeof page === "string" ? null : (lands?.(page) ?? null),
    seat = spot === null ? -1 : host.list().findIndex(section => section.dataset.page === spot);
  if (seat >= 0 && host.current().name !== spot) host.show(seat);
  const { name: on, lang } = host.current(),
    node = typeof page === "string" ? el("section", "slide old fe-wont") : pageOf(page, lang);
  if (reason !== null) node.append(el("p", "", reason));
  commit();
  dropSels();
  host.showAllSteps();
  see({ at, on, lang, node });
  if (typeof page === "string") return;
  rebreak(node);
  void document.fonts.ready.then(() => node.isConnected && rebreak(node));
  shown?.();
}
export function flip(): void {
  if (past) return see(null);
  const sight = against!.sight();
  if (typeof sight === "string") say(sight);
  else void showThen(sight);
}
export const showNow = (): void => see(null);
export function showPage(name: string): void {
  const at = host.list().findIndex(section => section.dataset.page === name);
  see(null);
  if (at >= 0 && name !== host.current().name) host.show(at);
}

export const lookWhole = (id: string): void =>
  void window.open(`api/archive/view?id=${id}`, "_blank");
function sightOf({ id, then, notes }: Diff, name: string | null): Sight | string {
  if (name === null || !then.includes(name)) return "那时还没有这一页";
  return {
    at: `api/archive/page?id=${id}&name=${encodeURIComponent(name)}`,
    shown: () => {
      if (notes[name])
        say({ only: "这一页只有讲稿不一样", also: "这一页的讲稿也不一样" }[notes[name]!], [
          "看那时的讲稿",
          () => lookWhole(id),
        ]);
    },
  };
}
function look(diff: Diff, name: string): void {
  if (here(name)) return showPage(name);
  void showThen(sightOf(diff, name) as Sight);
}
const here = (name: string) => host.pages().includes(name);
const words = ({ notes, files }: Diff, name: string) =>
  [
    { only: files[name] ? "讲稿不一样" : "只有讲稿不一样", also: "讲稿也不一样", same: "" }[
      notes[name] ?? "same"
    ],
    files[name] ? "它用的文件变了" : "",
  ]
    .filter(Boolean)
    .map(said => `，${said}`)
    .join("");
function differences(diff: Diff): Item[] {
  const { id, then, pages, other, reordered, notes } = diff,
    order = (name: string) => numberIn(host.pages(), name) || numberIn(then, name) - 0.5;
  const rows = [...pages]
    .sort((a, b) => order(a) - order(b))
    .map((name): Item => ({
      label: here(name)
        ? `第 ${numberIn(host.pages(), name)} 页${then.includes(name) ? words(diff, name) : "，那时还没有"}`
        : `那时的第 ${numberIn(then, name)} 页，现在删了`,
      on: past ? past.at === (sightOf(diff, name) as Sight).at : host.current().name === name,
      run: () => look(diff, name),
    }));
  const rest = [...other, ...(reordered ? ["页的顺序"] : [])];
  return [
    ...rows,
    ...(rows.length && rest.length ? ["-" as const] : []),
    ...rest.map((label): Item => ({ label, off: true })),
    ...(other.length || Object.keys(notes).length
      ? ["-" as const, { label: "看那时的整份稿子", run: () => lookWhole(id) }]
      : []),
  ];
}
function told({ pages, other, reordered, notes, files }: Diff): string {
  const seen = pages.filter(name => notes[name] !== "only" || files[name]).length;
  return [
    seen ? `${seen} 页` : "",
    Object.keys(notes).length ? "讲稿" : "",
    ...other,
    reordered ? "页的顺序" : "",
  ]
    .filter(Boolean)
    .join("、");
}

export function barButton(
  text: string,
  run: (at: HTMLElement) => void,
  menu = false,
): HTMLButtonElement {
  const node = el("button", "fe-b", text) as HTMLButtonElement;
  if (menu) node.append(icon("caret"));
  node.type = "button";
  node.onmousedown = e => e.preventDefault();
  node.onclick = () => run(node);
  return node;
}
const snapshot = (now: Diff): Against => ({
  id: now.id,
  held: () => now.id,
  sides: ["那时的", "现在的"],
  sight: () => sightOf(now, host.current().name),
  bar: sides => {
    const what = told(now);
    return [
      el("span", "fe-said", `和${dated(now.ts).replace(/^\d/, " $&")}的存档对比`),
      ...(what
        ? [
            barButton(`${what}不一样`, at => openMenu(at, differences(now)), true),
            sides,
            barButton("退回", at => void restoreMenu(at, now.id), true),
          ]
        : [el("span", "fe-alike", "现在的一样")]),
    ];
  },
  refresh: async () => {
    const fresh = await diffWith(now.id);
    return fresh && snapshot(fresh);
  },
});
export function compareBar(): HTMLElement[] {
  const now = against!,
    sides = el("span", "fe-sides"),
    end = barButton("", endCompare);
  const [old, live] = [
    barButton(now.sides[0], () => past || flip()),
    barButton(now.sides[1], () => past && flip()),
  ];
  old.classList.toggle("on", past !== null);
  live.classList.toggle("on", past === null);
  old.disabled = !past && typeof now.sight() === "string";
  old.title = live.title = t("放映时按 Tab 换着看", "Press Tab to switch while presenting");
  sides.append(old, live);
  end.classList.add("fe-square");
  end.title = t("不对比了", "Stop comparing");
  end.append(icon("close"));
  return [...now.bar(sides), end];
}

export function mountCompare(): void {
  document.head.append(fonts);
  const kept = held();
  if (kept?.startsWith(HELD_RECEIVED)) void reopen(kept);
  else if (kept) void compareWith(kept);
  let waiting = 0;
  for (const news of ["deck:swap", "deck:pages"])
    document.addEventListener(news, () => {
      clearTimeout(waiting);
      waiting = window.setTimeout(lookAgain, 400);
    });
  document.addEventListener("deck:dirty", e => {
    if (past && (e as CustomEvent<{ unsaved: number }>).detail.unsaved) flip();
  });
  document.addEventListener("mousedown", e => {
    if (!(e.target as Element).closest("#fe-banner, .fe-menu")) against?.left?.();
  });
  document.addEventListener("deck:show", () => {
    const { name, lang } = host.current();
    if (past && (inMaster() || past.on !== name || past.lang !== lang)) flip();
    against?.left?.();
  });
}
export const canFlip = (): boolean => against !== null && onPages() && ui.view.at !== "over";
