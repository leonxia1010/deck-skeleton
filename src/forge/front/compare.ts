import type { NoteDiff } from "../note-diff.ts";
import { el, get, sectionOf, stage } from "./dom.js";
import { dropSels, placeBox } from "./canvas.js";
import * as host from "./host.ts";
import { when } from "./history.js";
import { icon } from "./icons.ts";
import { frameKept, restoreMenu } from "./kept.ts";
import { type Item, openMenu } from "./menu.ts";
import { drawBanner, say } from "./notice.ts";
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
type Drawn = { readonly secs: readonly string[]; readonly look: string; readonly fonts: string };
type Past = {
  readonly name: string;
  readonly on: string | null;
  readonly lang: string;
  readonly node: HTMLElement;
};

const HELD = `deck-forge-compare:${location.pathname}`;
const fonts: HTMLElement = el("style");
const drawn = new Map<string, Promise<Drawn | null>>();
let diff: Diff | null = null,
  past: Past | null = null,
  asked = 0;

export const comparing = (): Diff | null => diff;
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
function hold(next: Diff | null): void {
  diff = next;
  paint();
  try {
    if (next) sessionStorage.setItem(HELD, next.id);
    else sessionStorage.removeItem(HELD);
  } catch {}
}
export async function compareWith(id: string): Promise<void> {
  if (diff?.id !== id) {
    see(null);
    drawn.clear();
  }
  const found = await diffWith(id);
  if (found) hold(found);
}
export function endCompare(): void {
  see(null);
  drawn.clear();
  hold(null);
}
async function again(): Promise<void> {
  if (!diff) return;
  const { id } = diff,
    fresh = await diffWith(id);
  if (diff?.id !== id) return;
  diff = fresh ?? diff;
  drawBanner();
}

async function showThen(name: string): Promise<void> {
  const { id, then, notes } = diff!,
    { name: on, lang } = host.current();
  if (!then.includes(name)) return say("那时还没有这一页");
  see(null);
  const mine = asked;
  if (!drawn.has(name))
    drawn.set(
      name,
      get(`api/archive/page?id=${id}&name=${encodeURIComponent(name)}`).then(
        ({ code, body }) => {
          if (code === 200) return body as Drawn;
          say(body.error);
          return null;
        },
        () => null,
      ),
    );
  const page = await drawn.get(name)!;
  if (!page) return void drawn.delete(name);
  if (mine !== asked) return;
  const node = host.apart(sectionOf(page.secs[host.deck.langs.indexOf(lang)]!) as HTMLElement);
  for (const mark of ["data-file", "data-page"]) node.removeAttribute(mark);
  node.className = "slide old";
  node.setAttribute("style", `${page.look};${node.getAttribute("style") ?? ""}`);
  fonts.textContent = page.fonts;
  commit();
  dropSels();
  host.showAllSteps();
  see({ name, on, lang, node });
  rebreak(node);
  void document.fonts.ready.then(() => node.isConnected && rebreak(node));
  if (notes[name])
    say({ only: "这一页只有讲稿不一样", also: "这一页的讲稿也不一样" }[notes[name]!], [
      "看那时的讲稿",
      () => lookWhole(id),
    ]);
}
export function flip(): void {
  if (past) return see(null);
  const { name } = host.current();
  if (name) void showThen(name);
}

export const lookWhole = (id: string): void =>
  void window.open(`api/archive/view?id=${id}`, "_blank");
function look(name: string): void {
  const at = host.list().findIndex(section => section.dataset.page === name);
  if (at < 0) return void showThen(name);
  see(null);
  host.show(at);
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
      on: past ? past.name === name : host.current().name === name,
      run: () => look(name),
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

function button(text: string, run: (at: HTMLElement) => void, menu = false): HTMLButtonElement {
  const node = el("button", "fe-b", text) as HTMLButtonElement;
  if (menu) node.append(icon("caret"));
  node.type = "button";
  node.onmousedown = e => e.preventDefault();
  node.onclick = () => run(node);
  return node;
}
export function compareBar(): HTMLElement[] {
  const now = diff!,
    what = told(now),
    sides = el("span", "fe-sides"),
    end = button("", endCompare);
  const [old, live] = [
    button("那时的", () => past || flip()),
    button("现在的", () => past && flip()),
  ];
  old.classList.toggle("on", past !== null);
  live.classList.toggle("on", past === null);
  old.disabled = !past && !now.then.includes(host.current().name ?? "");
  old.title = live.title = "放映时按 Tab 换着看";
  sides.append(old, live);
  end.classList.add("fe-square");
  end.title = "不对比了";
  end.append(icon("close"));
  return [
    el("span", "fe-said", `和${dated(now.ts).replace(/^\d/, " $&")}的存档对比`),
    ...(what
      ? [
          button(`${what}不一样`, at => openMenu(at, differences(now)), true),
          sides,
          button("退回", at => void restoreMenu(at, now.id), true),
        ]
      : [el("span", "fe-alike", "现在的一样")]),
    end,
  ];
}

export function mountCompare(): void {
  document.head.append(fonts);
  const id = held();
  if (id) void compareWith(id);
  let waiting = 0;
  document.addEventListener("deck:swap", () => {
    clearTimeout(waiting);
    waiting = window.setTimeout(again, 400);
  });
  document.addEventListener("deck:dirty", e => {
    if (past && (e as CustomEvent<{ unsaved: number }>).detail.unsaved) flip();
  });
  document.addEventListener("deck:show", () => {
    const { name, lang } = host.current();
    if (past && (inMaster() || past.on !== name || past.lang !== lang)) flip();
  });
}
export const canFlip = (): boolean => diff !== null && onPages() && ui.view.at !== "over";
