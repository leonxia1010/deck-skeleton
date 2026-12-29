import { isLayer, numberOf, pageFile, refKey, variants } from "./address.js";
import { commandButton, marks, relabel } from "./buttons.ts";
import { act, dirty, known, notesNow, opAt, ops, sourceOf, typedOp, undo } from "./doc.js";
import { el, post, same } from "./dom.js";
import { closeGoto } from "./goto.ts";
import * as host from "./host.ts";
import { languageName } from "./menus.ts";
import { say } from "./notice.ts";
import { noteTyped, settleNote } from "./page-notes.ts";
import { pointAt, pointAtNote, type Spot } from "./point.ts";
import { commit } from "./text.js";
import { lookAt, nameAt } from "./variants.ts";

type Hit = Spot & {
  readonly page: string;
  readonly note: number | null;
  readonly old: string;
  readonly value: unknown;
};
type Note = { readonly text: string };
type Row = { readonly hit: Hit; readonly at: number; readonly nth: number };
type Answer = { readonly hits: Hit[]; readonly batch: string; readonly what: string };
type Run = string | { readonly text?: string };
type Para = Run | { readonly runs: readonly Run[] };

const PAUSE = 120,
  BEFORE = 10,
  AFTER = 18;
const STOPPED = "没查到，本地服务停了";

const card = el("div"),
  what = el("input") as HTMLInputElement,
  into = el("input") as HTMLInputElement,
  everywhere = el("input") as HTMLInputElement,
  aside = el("input") as HTMLInputElement,
  takes = el("label");
const list = el("div", "fe-hits"),
  trouble = el("p", "fe-none");
card.id = "fe-find";
let one: HTMLElement, all: HTMLElement, foot: HTMLElement;

let rows: readonly Row[] = [];
let at = 0;
let arrived = false;
let asked = 0;
let timer = 0;
let lang = "";

export const findOpen = () => card.classList.contains("open");
export const found = () => rows.length;

export function openFind(): void {
  commit();
  closeGoto();
  card.classList.add("open");
  what.focus();
  what.select();
  void search();
}
export type Kept = {
  readonly what: string;
  readonly into: string;
  readonly everywhere: boolean;
  readonly aside: boolean;
};
export const keptFind = (): Kept | null =>
  findOpen()
    ? { what: what.value, into: into.value, everywhere: everywhere.checked, aside: aside.checked }
    : null;
export function reopenFind(kept: Kept): void {
  what.value = kept.what;
  into.value = kept.into;
  everywhere.checked = kept.everywhere;
  aside.checked = kept.aside;
  card.classList.add("open");
  void search();
}
export function closeFind(): void {
  asked++;
  card.classList.remove("open");
  (document.activeElement as HTMLElement | null)?.blur();
}

async function ask(to?: string): Promise<Answer | string> {
  const langs = everywhere.checked ? null : [host.current().lang];
  try {
    const { code, body } = await post("api/find", {
      find: what.value,
      to,
      langs,
      variants: aside.checked && !takes.hidden,
      ops,
      texts: dirty().map(typedOp),
    });
    return code === 200 ? body : body.error;
  } catch {
    return STOPPED;
  }
}
async function search(): Promise<void> {
  clearTimeout(timer);
  const mine = ++asked;
  lang = host.current().lang;
  const answer = what.value ? await ask() : null;
  if (mine !== asked) return;
  rows = answer && typeof answer !== "string" ? rowsOf(answer.hits) : [];
  at = Math.min(at, Math.max(0, rows.length - 1));
  draw(typeof answer === "string" ? answer : answer && !rows.length ? "没找到" : "");
}
function searchSoon(): void {
  clearTimeout(timer);
  timer = window.setTimeout(search, PAUSE);
}
function startOver(): void {
  at = 0;
  arrived = false;
  searchSoon();
}

function rowsOf(hits: readonly Hit[]): Row[] {
  const { value: needle } = what,
    pagesFirst = [...hits.filter(hit => !isLayer(hit)), ...hits.filter(isLayer)];
  return pagesFirst.flatMap(hit =>
    hit.old
      .split(needle)
      .slice(0, -1)
      .reduce<Row[]>(
        (seen, before, nth) => [
          ...seen,
          { hit, nth, at: nth ? seen[nth - 1]!.at + needle.length + before.length : before.length },
        ],
        [],
      ),
  );
}
function placeOf(hit: Hit): string {
  const take = nameAt(hit.file, "，");
  return isLayer(hit)
    ? hit.page
    : `第 ${numberOf(hit)} 页${take}${hit.note === null ? "" : take ? " 讲稿" : "讲稿"}`;
}
function draw(said: string): void {
  const { value: needle } = what;
  list.replaceChildren(
    ...rows.map(({ hit, at: from }, k) => {
      const row = el("button", "fe-hit"),
        text = hit.old.replaceAll("\n", " "),
        { cell } = hit;
      row.append(
        `${placeOf(hit)}　${text.slice(Math.max(0, from - BEFORE), from)}`,
        el("mark", "", needle),
        text.slice(from + needle.length, from + needle.length + AFTER),
      );
      row.title = [
        placeOf(hit),
        host.deck.langs.length > 1 ? languageName(hit.lang) : "",
        cell ? `第 ${cell[0]! + 1} 行第 ${cell[1]! + 1} 格` : "",
        hit.note === null ? "" : `第 ${hit.note + 1} 条`,
      ]
        .filter(Boolean)
        .join("，");
      row.onmousedown = (e: Event) => e.preventDefault();
      row.onclick = () => void visit(k);
      return row;
    }),
  );
  trouble.textContent = said;
  trouble.hidden = !said;
  takes.hidden = !Object.keys(variants).length;
  list.hidden = foot.hidden = !rows.length;
  relabel(all, `换掉这 ${rows.length} 处`);
  light();
  marks();
}
function light(): void {
  [...list.children].forEach((row, k) => row.classList.toggle("on", k === at));
  list.children[at]?.scrollIntoView({ block: "nearest" });
}

async function reach(hits: readonly Hit[]): Promise<boolean> {
  for (const file of new Set(hits.map(hit => hit.file))) {
    if (!known(file)) return (say("那里刚删掉，重新查了一遍"), void search(), false);
    if (pageFile(file) === file) continue;
    const said = await lookAt(file, false);
    if (said) return (say(said), false);
  }
  return true;
}
async function visit(k: number): Promise<void> {
  const row = rows[k];
  if (!row) return;
  at = k;
  arrived = true;
  light();
  if (!(await reach([row.hit])) || rows[at] !== row) return;
  if (row.hit.note === null) pointAt(row.hit, true);
  else pointAtNote(row.hit, row.hit.note);
}
function step(by: number): void {
  if (rows.length) void visit(arrived ? (at + by + rows.length) % rows.length : at);
}

const noteList = ({ file, lang }: Hit): Note[] => notesNow(file, lang);
const notesOp = ({ file, lang }: Hit, list: readonly Note[], more: object) => ({
  file,
  lang,
  op: "notes",
  value: list.filter(note => note.text.trim()),
  ...more,
});
function swapOne({ hit, nth }: Row): object {
  if (hit.note !== null)
    return notesOp(
      hit,
      noteList(hit).map((note, k) =>
        k === hit.note
          ? { ...note, text: swapNth(note.text, what.value, into.value, nth) as string }
          : note,
      ),
      {},
    );
  const typed = dirty().find(
    r => refKey(r) === refKey(hit) && same(r.cell ?? null, hit.cell ?? null),
  );
  const value = swapNth(typed ? typed.value : sourceOf(hit), what.value, into.value, nth);
  return opAt(hit, "text", hit.cell ? { value, cell: hit.cell } : { value });
}
function swapEvery(hits: readonly Hit[], more: object): object[] {
  const inText = hits.filter(hit => hit.note === null),
    inNotes = hits.filter(hit => hit.note !== null);
  const pages = inNotes
    .map(hit => inNotes.filter(({ file, lang }) => file === hit.file && lang === hit.lang))
    .filter((mine, k) => mine[0] === inNotes[k]);
  return [
    ...inText.map(({ value, cell, ...hit }) =>
      opAt(hit, "text", { value, ...more, ...(cell ? { cell } : {}) }),
    ),
    ...pages.map(mine =>
      notesOp(
        mine[0]!,
        noteList(mine[0]!).map(
          (note, k) => (mine.find(hit => hit.note === k)?.value as Note | undefined) ?? note,
        ),
        more,
      ),
    ),
  ];
}

export async function replaceOne(): Promise<void> {
  if (blankOnly()) return;
  if (noteTyped()) {
    settleNote();
    await search();
  }
  const row = rows[at];
  if (!row || !(await reach([row.hit]))) return;
  const op = swapOne(row);
  await visit(at);
  act([op]);
  one.focus();
  told(1);
}
export async function replaceAll(): Promise<void> {
  if (blankOnly()) return;
  settleNote();
  const answer = await ask(into.value);
  if (typeof answer === "string") return say(answer);
  const count = rowsOf(answer.hits).length,
    { batch } = answer;
  if (!count) return void search();
  if (!(await reach(answer.hits))) return;
  act(swapEvery(answer.hits, { batch, what: answer.what }));
  (document.activeElement as HTMLElement | null)?.blur();
  told(count);
}
function blankOnly(): boolean {
  const blank = into.value !== "" && !into.value.trim();
  if (blank) say("「替换为」里只有空格，先填上字");
  return blank;
}
function told(count: number): void {
  say(`换了 ${count} 处`, ["撤销", undo]);
  void search();
}

const textOf = (run: Run) => (typeof run === "string" ? run : (run.text ?? ""));
const runsOf = (para: Para): readonly Run[] =>
  typeof para === "object" && "runs" in para ? para.runs : [para];
function swapNth(value: any, needle: string, to: string, nth: number): unknown {
  if (!Array.isArray(value)) return swapInPara(value, needle, to, nth);
  let left = nth;
  return value.map((para: Para) => {
    const mine = left,
      count = runsOf(para).map(textOf).join("").split(needle).length - 1;
    left -= count;
    return mine >= 0 && mine < count ? swapInPara(para, needle, to, mine) : para;
  });
}
function swapInPara(para: Para, needle: string, to: string, nth: number): Para {
  const runs = runsOf(para),
    texts = runs.map(textOf),
    pieces = texts.join("").split(needle);
  const from = pieces.slice(0, nth + 1).join(needle).length,
    until = from + needle.length;
  let start = 0;
  const swapped = runs.flatMap((run, k) => {
    const text = texts[k]!,
      begin = start,
      cut = (point: number) => Math.max(0, Math.min(text.length, point - begin));
    start += text.length;
    const now =
      text.slice(0, cut(from)) + (from >= begin && from < start ? to : "") + text.slice(cut(until));
    return now === text
      ? [run]
      : now || runs.length === 1
        ? [typeof run === "string" ? now : { ...run, text: now }]
        : [];
  });
  if (typeof para === "object" && "runs" in para)
    return { ...para, runs: swapped.length ? swapped : [{ text: "" }] };
  return swapped[0]!;
}

function box(input: HTMLInputElement, hint: string): HTMLInputElement {
  input.type = "text";
  input.placeholder = hint;
  input.setAttribute("aria-label", hint);
  return input;
}
export function mountFind(): void {
  const top = el("div", "fe-line"),
    mid = el("div", "fe-line"),
    both = el("label");
  one = commandButton("find-replace-one", "text", undefined, "fe-plain");
  all = commandButton("find-replace-all", "text", undefined, "fe-main");
  foot = el("div", "fe-foot");
  foot.append(one, all);
  everywhere.type = "checkbox";
  both.append(everywhere, "所有语言");
  both.hidden = host.deck.langs.length < 2;
  aside.type = "checkbox";
  aside.checked = true;
  takes.append(aside, "没在用的方案");
  const close = commandButton("find-close", "icon");
  close.tabIndex = -1;
  top.append(box(what, "查找"), close);
  mid.append(box(into, "替换为"));
  card.append(top, mid, both, takes, trouble, list, foot);
  document.getElementById("fe")!.append(card);
  draw("");
  what.oninput = everywhere.onchange = aside.onchange = startOver;
  card.onkeydown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey) return;
    e.stopPropagation();
    if (e.key === "Enter" && !e.isComposing && e.target instanceof HTMLInputElement)
      step(e.shiftKey ? -1 : 1);
  };
  document.addEventListener("deck:dirty", () => findOpen() && searchSoon());
  document.addEventListener(
    "deck:show",
    () => findOpen() && !everywhere.checked && lang !== host.current().lang && searchSoon(),
  );
}
