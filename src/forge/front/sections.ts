import { type Section, sectionsOf } from "../sections.ts";
import { commandButton } from "./buttons.ts";
import { follow, select } from "./canvas.js";
import { act, nameIn, pagesNow } from "./doc.js";
import { pageFileOf } from "./address.js";
import { el } from "./dom.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { openMenu, type Spot } from "./menu.ts";
import { say } from "./notice.ts";
import {
  chosen,
  dragDown,
  dropPages,
  left,
  markCur,
  railItems,
  rowOf,
  rows,
  shutPages,
  typeName,
} from "./pages.js";
import { commit } from "./text.js";
import { keepInTab, keptInTab } from "./session.ts";
import { inMaster, setRail, ui } from "./ui.ts";

export type Page = {
  readonly file: string;
  readonly name: string;
  readonly section: string | null;
};
type Part = Section<Page>;
type Mark = { readonly page: string; readonly name: string };
type View = {
  readonly shut: readonly Mark[];
  readonly only: Mark | null;
  readonly at: string | null;
};
type Head = HTMLElement & { _pages: string[] };

const KEPT = `deck-forge-sections:${location.pathname}`;
const all = el("button", "fe-section-all", "显示全部节") as HTMLButtonElement;
all.type = "button";
all.onmousedown = e => e.preventDefault();
all.onclick = () => showOnly(null);

let view: View | null = null;
const viewNow = () => (view ??= keptInTab<View>(KEPT) ?? { shut: [], only: null, at: null });
function look(next: Partial<View>): void {
  view = { ...viewNow(), ...next };
  keepInTab(KEPT, view);
}

export const partsNow = (): Part[] => sectionsOf(pagesNow() as Page[]);
const named = () => partsNow().filter(part => part.name !== null);
const partOf = (parts: readonly Part[], file: string) =>
  parts.find(part => part.first.file === file)!;
const filesOf = (part: Part) => part.pages.map(page => page.file);
const marked = (part: Part): Mark => ({ page: part.first.name, name: part.name! });
const found = (parts: readonly Part[], mark: Mark | null) =>
  (mark &&
    (parts.find(part => part.first.name === mark.page) ??
      parts.find(part => part.name === mark.name))) ??
  null;
const heads = () => [...left.children].filter((node): node is Head => "_pages" in node);

export const showingOne = () => found(named(), viewNow().only) !== null;
export const startsHere = (file: string) => named().some(part => part.first.file === file);
export const wholeSection = (files: readonly string[]): string | null =>
  named().find(
    part => part.pages.length === files.length && filesOf(part).every(file => files.includes(file)),
  )?.first.file ?? null;

function headFor(name: string, pages: string[]): Head {
  const head = Object.assign(el("div", "fe-section"), { _pages: pages }),
    title = el("b", "", name);
  title.title = name;
  head.append(icon("caret"), title, el("span", "", `${pages.length || ""}`));
  return head;
}
function draw(part: Part): Head {
  const file = part.first.file,
    head = headFor(part.name!, filesOf(part)),
    inside = (e: Event) => (e.target as Element).closest("button,input") !== null;
  head.append(commandButton("section-context-menu", "icon", "", "fe-section-more"));
  head.onmousedown = e => {
    if (e.button || inside(e)) return;
    e.preventDefault();
    commit();
    select(null);
    left.focus();
    follow(
      e,
      () => dragSection(file),
      () => showingOne() || flip(file),
    );
  };
  head.ondblclick = e => inside(e) || renameSection(file);
  head.oncontextmenu = e => {
    e.preventDefault();
    sectionMenu({ x: e.clientX, y: e.clientY }, file);
  };
  return head;
}
export function drawSections(): void {
  if (inMaster()) return;
  const parts = named();
  for (const part of parts) {
    const first = rows().find((row: { _s: HTMLElement }) =>
      filesOf(part).includes(pageFileOf(row._s)),
    );
    if (first) left.insertBefore(draw(part), first);
  }
  if (parts.length) left.prepend(all);
}

export function followSection(): void {
  if (inMaster()) return shutPages([]);
  const parts = partsNow(),
    sections = parts.filter(part => part.name !== null),
    file: string = pageFileOf(host.current().el),
    name = nameIn(file);
  const came = name !== viewNow().at,
    home = parts.find(part => filesOf(part).includes(file)),
    kept = found(sections, viewNow().only),
    only = came && kept !== home ? null : kept;
  const shut = [...new Set(viewNow().shut.flatMap(mark => found(sections, mark) ?? []))].filter(
    part => !(came && part === home),
  );
  look({ shut: shut.map(marked), only: only && marked(only), at: name });
  const away = parts.filter(part => (only ? part !== only : shut.includes(part))).flatMap(filesOf);
  shutPages(away);
  for (const row of rows() as (HTMLElement & { _s: HTMLElement })[])
    row.hidden = away.includes(pageFileOf(row._s));
  for (const head of heads()) {
    const part = partOf(parts, head._pages[0]!),
      closed = !only && shut.includes(part);
    head.hidden = only !== null && part !== only;
    head.classList.toggle("shut", closed);
    head.classList.toggle("cur", closed && part === home);
  }
  all.hidden = only === null;
}
function flip(file: string): void {
  const { shut } = viewNow(),
    mine = marked(partOf(named(), file)),
    rest = shut.filter(mark => mark.page !== mine.page);
  look({ shut: rest.length < shut.length ? rest : [...shut, mine] });
  markCur();
}
function showOnly(file: string | null): void {
  const part = file === null ? null : partOf(named(), file);
  look({ only: part && marked(part) });
  if (part && !filesOf(part).includes(pageFileOf(host.current().el)))
    host.show(host.list().findIndex(page => pageFileOf(page) === file));
  markCur();
}

function dragSection(file: string): ReturnType<typeof dragDown> | null {
  const { length } = named();
  if (length < 2 || showingOne()) return null;
  const aim = (y: number) => {
    const tops = heads().map(head => head.getBoundingClientRect().top),
      end = (railItems() as HTMLElement[]).at(-1)!.getBoundingClientRect().bottom,
      at = tops.findIndex((top, k) => y < (top + (tops[k + 1] ?? end)) / 2);
    return at < 0 ? { at: length, edge: end + 7 } : { at, edge: tops[at]! - 7 };
  };
  return dragDown(aim, ({ at }: { at: number }) => put(file, at));
}
function put(file: string, at: number): void {
  const parts = named(),
    part = partOf(parts, file),
    before = parts[at],
    list = pagesNow() as Page[],
    to = parts.slice(0, at).filter(other => other !== part).length + 1;
  dropPages(
    filesOf(part),
    before ? list.indexOf(list.find(page => page.file === before.first.file)!) : list.length,
    undefined,
    `「${part.name}」挪成了第 ${to} 节`,
  );
}
export function moveSection(file: string, by: 1 | -1): void {
  const parts = named(),
    to = parts.indexOf(partOf(parts, file)) + by;
  if (to < 0 || to >= parts.length)
    return say(by < 0 ? "这一节已经在最前面了" : "这一节已经在最后面了");
  put(file, by < 0 ? to : to + 1);
}

function call(file: string, value: string): void {
  if (!value) return say("节的名字是空的，没改");
  act([{ file, op: "page-section", value }]);
}
function renameSection(file: string): void {
  commit();
  const title = heads()
      .find(head => head._pages[0] === file)!
      .querySelector("b")!,
    was = partOf(named(), file).name!;
  typeName(title, was, (now: string | null) => {
    title.textContent = was;
    if (now !== null) call(file, now);
  });
}
export function startSection(): void {
  commit();
  if (!ui.rail) setRail(true);
  const file = chosen()[0]!,
    head = headFor("", []),
    names = named().map(part => part.name),
    row = rowOf(host.list().find(page => pageFileOf(page) === file));
  let name = "新的一节";
  for (let n = 2; names.includes(name); n++) name = `新的一节 ${n}`;
  left.insertBefore(head, row);
  typeName(head.querySelector("b"), name, (now: string | null, keep: boolean) => {
    head.remove();
    if (keep) call(file, now ?? name);
  });
}
function dropSection(file: string): void {
  const { name } = partOf(named(), file);
  act([{ file, op: "page-section", value: null }]);
  say(`删掉了「${name}」这一节，页都留着；⌘Z 能撤销`);
}
export function sectionMenu(at: Spot, from?: string): void {
  const file = from ?? (at as HTMLElement).closest<Head>(".fe-section")!._pages[0]!,
    parts = named(),
    k = parts.indexOf(partOf(parts, file)),
    only = showingOne();
  commit();
  left.focus();
  openMenu(at, [
    { label: "重命名", run: () => renameSection(file) },
    { label: "只看这一节", ticked: only, run: () => showOnly(only ? null : file) },
    "-",
    { label: "往前挪一节", off: k === 0, run: () => moveSection(file, -1) },
    { label: "往后挪一节", off: k === parts.length - 1, run: () => moveSection(file, 1) },
    "-",
    { label: "删掉这一节，页留着", run: () => dropSection(file) },
  ]);
}
