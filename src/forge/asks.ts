import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { reviewFile } from "../deck/edit.ts";
import { keepIn } from "../deck/assets.ts";
import { BadRequest, BrokenFile } from "../deck/error.ts";
import { dump, isObj, type Json as Loose } from "../deck/json.ts";
import { pageName } from "../deck/names.ts";
import { Conflict } from "../deck/pages.ts";
import { textAt } from "../deck/read.ts";
import { sha1, stamps } from "../deck/serve.ts";
import { SHAPES } from "../pptx/shape-kinds.ts";
import { lookNow, type Now, staysOf } from "./copies.ts";
import type { Json, Raw } from "./deck.ts";
import {
  type Asked,
  askStands,
  cellsOf,
  CHANGE,
  type Change,
  type History,
  HISTORY,
  historyIn,
  parseRaw,
  plain,
  readHistory,
  SEEN,
  undoneAsks,
  wordsOf,
} from "./edit.ts";
import {
  PAGE,
  type Patch,
  PATCH,
  staysOn,
  type Touch,
  TOUCH,
  type Turned,
  type Varied,
} from "./patch.ts";
import {
  list,
  maybe,
  number,
  object,
  oneOf,
  raw,
  type Shape,
  type Shaped,
  text,
  textOrNull,
} from "./shape.ts";
import { SAID, THREAD } from "./threads.ts";
import { keyInHistory, placeOfKey } from "./variants.ts";
import type { Finished, Kept, Records, Texts } from "./worked.ts";

const AI = join("review", "ai");
const COMMENTS = join("review", "comments.json");
const REPLIES = join("review", "replies.json");
const ALIVE_MS = 6000;
const BUSY_MS = 30 * 60_000;
export const BEAT_MS = 1500;

const TO = object({ id: text, by: text });
const ASK = object({ id: text, ts: text, page: textOrNull, thread: THREAD, to: maybe(TO) });
const TAKE = object({ ask: text, by: textOrNull, ts: text, before: maybe(raw as Shape<Texts>) });
const DONE = object({
  ask: text,
  by: text,
  ts: text,
  text,
  failed: maybe(oneOf([true])),
  patch: maybe(PATCH),
  own: maybe(list(text)),
  seen: maybe(SEEN),
  taken: maybe(list(TOUCH)),
  left: list(text),
});
const KEPT = object({ ts: text, after: textOrNull, keep: number, drop: number, add: list(text) });
const LATEST = object({ snapshot: text, changes: list(text) });
const CHECKED = object({ ask: text, found: list(text), error: maybe(text) });
const WAITER = object({ id: text, by: text, since: text, beat: text });
const HAND = object({ id: text, msgs: list(SAID), to: maybe(text), again: maybe(oneOf([true])) });

export type Said = Shaped<typeof SAID>;
export type Ask = Shaped<typeof ASK>;
export type Take = Shaped<typeof TAKE>;
export type Done = Shaped<typeof DONE>;
export type Waiter = Shaped<typeof WAITER>;
export type State = "waiting" | "taken" | "done" | "failed";
type Turn = { ask: Ask; take: Take | null; done: Done | null };
type Folder = "asks" | "taken" | "done" | "checked" | "waiting" | `kept/${string}`;

export type Did = {
  page: string | null;
  variant?: number;
  layout: string | null;
  lang: string;
  block: string;
  cell: [number, number] | null;
  kind:
    | "text"
    | "move"
    | "size"
    | "style"
    | "order"
    | "add"
    | "delete"
    | "notes"
    | "layout"
    | "setting"
    | "page-add"
    | "page-del"
    | "page-order"
    | "variant";
  what: string;
  keys: string[];
  old: string;
  new: string;
};
export type View = {
  id: string;
  thread: string;
  page: string | null;
  said: string;
  msgs: number;
  ts: string;
  to: { id: string; by: string } | null;
  state: State;
  by: string | null;
  taken: string | null;
  finished: string | null;
  reply: string | null;
  did: Did[] | null;
  left: string[];
  layout: { found: string[]; error: string | null } | null;
  undoable: boolean;
  gone: boolean;
  undone: boolean;
  stays: string | null;
};

const now = () => new Date().toISOString();
let seq = 0;
export const newId = (kind: "a" | "w") =>
  kind +
  Date.now().toString(36) +
  (seq++ % 36).toString(36) +
  Math.floor(Math.random() * 1296)
    .toString(36)
    .padStart(2, "0");

const pathOf = (root: string, folder: Folder, id: string) => join(root, AI, folder, `${id}.json`);

function draft(root: string, folder: Folder, id: string, data: object): string {
  keepIn(root, [join(AI, ".gitignore"), join(AI, folder)]);
  mkdirSync(join(root, AI, folder), { recursive: true });
  const ignore = join(root, AI, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n");
  const tmp = join(root, AI, folder, `.${id}.${process.pid}.${seq++}.tmp`);
  writeFileSync(tmp, JSON.stringify(data, null, 1) + "\n");
  return tmp;
}

function putNew(root: string, folder: Folder, id: string, data: object): boolean {
  const tmp = draft(root, folder, id, data);
  try {
    linkSync(tmp, pathOf(root, folder, id));
    return true;
  } catch (e) {
    if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

function put(root: string, folder: Folder, id: string, data: object): void {
  renameSync(draft(root, folder, id, data), pathOf(root, folder, id));
}

function idsIn(root: string, folder: Folder): string[] {
  const dir = join(root, AI, folder);
  return existsSync(dir)
    ? readdirSync(dir)
        .filter(f => f.endsWith(".json"))
        .map(f => f.slice(0, -5))
        .sort()
    : [];
}

function shaped<T>(path: string, shape: Shape<T>, name: string): T | null {
  let said: string;
  try {
    said = textAt(path);
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return null;
    throw e;
  }
  const data = parseRaw(said, name),
    fault = shape.fault(data);
  if (fault)
    throw new BrokenFile(`${name} 写坏了${fault.at}${fault.says}。这个文件由程序写，删掉它再试`);
  return data as T;
}

function get<T>(root: string, folder: Folder, id: string, shape: Shape<T>): T | null {
  return shaped(pathOf(root, folder, id), shape, join(AI, folder, `${id}.json`));
}

const askOf = (root: string, id: string) => get(root, "asks", id, ASK)!;
const takeOf = (root: string, id: string) => get(root, "taken", id, TAKE);
const doneOf = (root: string, id: string) => get(root, "done", id, DONE);
const inOrder = (a: { ts: string; id: string }, b: { ts: string; id: string }) =>
  a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : 1;

function turnOf(root: string, ask: Ask): Turn {
  return { ask, take: takeOf(root, ask.id), done: doneOf(root, ask.id) };
}

function turns(root: string): Turn[] {
  return idsIn(root, "asks")
    .map(id => askOf(root, id))
    .sort(inOrder)
    .map(ask => turnOf(root, ask))
    .filter(t => t.take?.by !== null);
}

const stateOf = ({ take, done }: Turn): State =>
  done ? (done.failed ? "failed" : "done") : take ? "taken" : "waiting";

export function live(root: string): Waiter[] {
  return idsIn(root, "waiting")
    .flatMap(id => get(root, "waiting", id, WAITER) ?? [])
    .filter(w => Date.now() - Date.parse(w.beat) < ALIVE_MS)
    .sort((a, b) => inOrder({ ts: a.since, id: a.id }, { ts: b.since, id: b.id }));
}

export function beat(root: string, me: Omit<Waiter, "beat">): void {
  put(root, "waiting", me.id, { ...me, beat: now() });
}

export function leave(root: string, id: string): void {
  rmSync(pathOf(root, "waiting", id), { force: true });
}

export function sweep(root: string): void {
  keepIn(root, [join(AI, "waiting")]);
  const here = new Set(live(root).map(w => w.id));
  for (const id of idsIn(root, "waiting")) if (!here.has(id)) leave(root, id);
}

type Thread = Shaped<typeof THREAD>;

function threadsIn(root: string): { page: string | null; thread: Raw }[] {
  const path = join(root, COMMENTS);
  if (!existsSync(path)) return [];
  const state = parseRaw(textAt(path), COMMENTS);
  const some = (v: Json | undefined) => (Array.isArray(v) ? v.filter(raw.fits) : []);
  return [
    ...some(state.all).map(thread => ({ page: null, thread })),
    ...Object.entries(raw.fits(state.pages) ? state.pages : {}).flatMap(([page, p]) =>
      some(raw.fits(p) ? p.marks : undefined).map(thread => ({ page, thread })),
    ),
  ];
}

export function hand(root: string, body: Json): View {
  const fault = HAND.fault(body);
  if (fault) throw new BadRequest(`${fault.at}${fault.says}`);
  const { id, msgs, to, again: repeat } = body as Shaped<typeof HAND>;
  const found = threadsIn(root).find(t => t.thread.id === id);
  if (!found) throw new Conflict("这条批注还没存上，存好再交给 AI");
  const broken = THREAD.fault(found.thread);
  if (broken) throw new BadRequest(`这条批注${broken.at}${broken.says}`);
  const thread = found.thread as Thread;
  const said = (list: readonly Said[]) => list.map(m => [m.by, m.ts, m.text]);
  if (!msgs.length || !isDeepStrictEqual(said(thread.msgs), said(msgs)))
    throw new Conflict("这条批注刚被改过，和你看到的不一样。看过新的再交给 AI");
  const waiter = to === undefined ? undefined : live(root).find(w => w.id === to);
  if (to !== undefined && !waiter) throw new Conflict("你选的那个 AI 不在等了，换一个，或者不指定");
  const last = turns(root).findLast(t => t.ask.thread.id === id);
  const again = last && isDeepStrictEqual(said(last.ask.thread.msgs), said(msgs));
  if (again && !repeat && (last.take || to === undefined || last.ask.to?.id === to))
    return viewOf(root, last);
  const dropped =
    last &&
    !last.take &&
    putNew(root, "taken", last.ask.id, { ask: last.ask.id, by: null, ts: now() });
  if (again && !last.take && !dropped) return viewOf(root, turnOf(root, last.ask));
  const ask: Ask = {
    id: newId("a"),
    ts: now(),
    page: found.page,
    thread,
    ...(waiter ? { to: { id: waiter.id, by: waiter.by } } : {}),
  };
  put(root, "asks", ask.id, ask);
  return viewOf(root, { ask, take: null, done: null });
}

function chosen(ask: Ask, here: readonly Waiter[]): Waiter | undefined {
  const { to } = ask;
  return to ? (here.find(w => w.id === to.id) ?? here.findLast(w => w.by === to.by)) : here.at(-1);
}

function asNow(root: string, ask: Ask): Ask | undefined {
  const found = threadsIn(root).find(t => t.thread.id === ask.thread.id);
  if (!found || found.thread.resolved === true || found.thread.to === "people") return undefined;
  const { page, thread } = found,
    { variant: _, waits: _w, ...asked } = ask.thread;
  return {
    ...ask,
    page,
    thread: {
      ...asked,
      ...(typeof thread.waits === "string"
        ? { waits: thread.waits }
        : typeof thread.variant === "number"
          ? { variant: thread.variant }
          : {}),
    },
  };
}

export function nextFor(root: string, me: string): Ask | undefined {
  const taken = new Set(idsIn(root, "taken")),
    open = idsIn(root, "asks").filter(id => !taken.has(id));
  if (!open.length) return undefined;
  const here = live(root);
  return open
    .map(id => askOf(root, id))
    .sort(inOrder)
    .filter(ask => chosen(ask, here)?.id === me)
    .flatMap(ask => asNow(root, ask) ?? [])[0];
}

export function take(root: string, ask: string, by: string, before?: Texts): boolean {
  return putNew(root, "taken", ask, { ask, by, ts: now(), ...(before ? { before } : {}) });
}

const fresh = ({ take, done }: Turn) =>
  !done && take !== null && Date.now() - Date.parse(take.ts) < BUSY_MS;

export function workerNow(root: string): string | undefined {
  const names = new Set(
    turns(root)
      .filter(fresh)
      .map(t => t.take!.by!),
  );
  return names.size === 1 ? [...names][0] : undefined;
}

export function find(root: string, id: string): Turn | "thread" | null {
  const all = turns(root),
    exact = all.find(t => t.ask.id === id);
  if (exact) return exact;
  return (
    all.findLast(t => t.ask.thread.id === id && !t.done) ??
    (threadsIn(root).some(t => t.thread.id === id) ? "thread" : null)
  );
}

function dropKept(root: string, ask: string): void {
  const dir = join(AI, "kept", ask);
  keepIn(root, [dir]);
  rmSync(join(root, dir), { recursive: true, force: true });
}

const keyed = (history: string | undefined): [string, Change][] =>
  historyIn(history).applied.map(c => [
    sha1(JSON.stringify({ ...c, file: keyInHistory(c.file) })),
    c,
  ]);

function noteIn<T>(root: string, folder: Folder, id: string, shape: Shape<T>): T | null {
  try {
    return get(root, folder, id, shape);
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return null;
  }
}

function turnedList(
  was: readonly string[],
  now: readonly string[],
): { keep: number; drop: number; add: string[] } {
  const most = Math.min(was.length, now.length);
  let keep = 0,
    tail = 0;
  while (keep < most && was[keep] === now[keep]) keep++;
  while (tail < most - keep && was.at(-1 - tail) === now.at(-1 - tail)) tail++;
  return { keep, drop: was.length - keep - tail, add: now.slice(keep, now.length - tail) };
}

export function noteKept(
  root: string,
  snapshot: string,
  history: string | undefined,
  ts: string,
): void {
  try {
    const dir = join(root, AI, "kept"),
      noted = existsSync(dir) ? readdirSync(dir) : [],
      open = turns(root).filter(t => !t.done && t.take?.before);
    for (const id of noted) if (!open.some(t => t.ask.id === id)) dropKept(root, id);
    const changes = keyed(history),
      now = changes.map(([key]) => key);
    for (const { ask, take } of open) {
      if (take!.ts > ts) continue;
      const folder = `kept/${ask.id}` as const,
        start = keyed(take!.before![HISTORY]).map(([key]) => key);
      const last = noteIn(root, folder, "latest", LATEST) ?? { snapshot: null, changes: start },
        stored = new Set([...start, ...last.changes]);
      for (const [key, change] of changes)
        if (!stored.has(key)) putNew(root, `${folder}/changes`, key, change);
      if (
        putNew(root, folder, snapshot, {
          ts,
          after: last.snapshot,
          ...turnedList(last.changes, now),
        })
      )
        put(root, folder, "latest", { snapshot, changes: now });
      if (doneOf(root, ask.id)) dropKept(root, ask.id);
    }
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
  }
}

function keptFor(root: string, { ask, take }: Pick<Turn, "ask" | "take">): Records {
  const folder = `kept/${ask.id}` as const,
    start = new Map(keyed(take!.before?.[HISTORY]));
  const once = <T>(read: (name: string) => T) => {
    const known = new Map<string, T>();
    return (name: string): T => {
      if (!known.has(name)) known.set(name, read(name));
      return known.get(name)!;
    };
  };
  const noteOf = once(snapshot => noteIn(root, folder, snapshot, KEPT)),
    changeOf = once(key => noteIn(root, `${folder}/changes`, key, CHANGE));
  const of = once((snapshot): Kept | undefined => {
    const notes: Shaped<typeof KEPT>[] = [];
    for (let at: string | null = snapshot; at !== null; at = notes.at(-1)!.after) {
      const note = noteOf(at);
      if (!note) return undefined;
      notes.push(note);
    }
    const keys = notes.reduceRight(
      (list, { keep, drop, add }) => list.toSpliced(keep, drop, ...add),
      [...start.keys()],
    );
    const applied = keys.flatMap(key => start.get(key) ?? changeOf(key) ?? []);
    return applied.length === keys.length ? { ts: notes[0]!.ts, applied } : undefined;
  });
  const beside = (moment: number): (Kept | undefined)[] => {
    let last = noteIn(root, folder, "latest", LATEST)?.snapshot ?? null,
      next: string | null = null;
    while (last !== null && Date.parse(noteOf(last)?.ts ?? "") > moment)
      [next, last] = [last, noteOf(last)!.after];
    return [last, next].map(snapshot => (snapshot === null ? undefined : of(snapshot)));
  };
  return { of, beside };
}

export function around(
  root: string,
  { ask, take }: Turn,
): { finished: Finished[]; busy: Set<string>; kept: Records } {
  const others = turns(root).filter(t => t.ask.id !== ask.id && t.take);
  return {
    kept: keptFor(root, { ask, take }),
    finished: others.flatMap(t =>
      t.done?.patch && t.done.ts > take!.ts
        ? [{ ts: t.done.ts, patch: t.done.patch, own: t.done.own ?? [], seen: t.done.seen }]
        : [],
    ),
    busy: new Set(
      others.flatMap(t =>
        fresh(t) && t.ask.page !== null && t.ask.page !== ask.page ? [t.ask.page] : [],
      ),
    ),
  };
}

export function finish(root: string, { ask, take }: Turn, said: Omit<Done, "ask" | "ts">): Done {
  putNew(root, "done", ask.id, { ask: ask.id, ts: now(), ...said });
  put(root, "taken", ask.id, { ask: ask.id, by: take!.by, ts: take!.ts });
  dropKept(root, ask.id);
  return doneOf(root, ask.id)!;
}

type Replies = Record<string, Loose>;
const listIn = (all: Replies, thread: string) => (Array.isArray(all[thread]) ? all[thread] : []);

export function repliesNow(root: string): Replies {
  const out = { ...(reviewFile(root, "replies.json") as Replies) };
  for (const { ask, done } of turns(root)) {
    if (!done) continue;
    const had = listIn(out, ask.thread.id),
      entry = { by: done.by, ts: done.ts, text: done.text };
    if (!had.some(r => isObj(r) && r.ts === entry.ts && r.text === entry.text))
      out[ask.thread.id] = [...had, entry];
  }
  return out;
}

export function writeReplies(
  root: string,
  more?: { thread: string; by: string; text: string },
): void {
  const all = repliesNow(root);
  if (more)
    all[more.thread] = [...listIn(all, more.thread), { by: more.by, ts: now(), text: more.text }];
  const tmp = join(root, `${REPLIES}.${process.pid}.tmp`);
  keepIn(root, ["review"]);
  mkdirSync(join(root, "review"), { recursive: true });
  writeFileSync(tmp, dump(all, { indent: 2 }) + "\n");
  renameSync(tmp, join(root, REPLIES));
}

const sizeOf = (v: Json | undefined) => (Array.isArray(v) ? v.slice(2) : []);
const wholeWords = (v: Json | undefined) => (raw.fits(v) ? wordsOf(v) : "");
const samePlace = (a: Touch, b: Touch) =>
  a.page === b.page && a.layout === b.layout && a.block === b.block && a.step.lang === b.step.lang;

function didTo(t: Touch, all: readonly Touch[]): Did[] {
  const { key, old, new: now, lang } = t.step;
  const one = (kind: Did["kind"], what: string, more: Partial<Did> = {}): Did => ({
    page: t.page ?? null,
    layout: t.layout ?? null,
    lang,
    block: t.block,
    cell: null,
    kind,
    what,
    keys: key === undefined ? [] : [key],
    old: "",
    new: "",
    ...more,
  });
  if (t.block === PAGE) {
    if (key === "layout") return [one("layout", "换版式", { old: plain(old), new: plain(now) })];
    if (t.page === undefined || !raw.fits(old) || !raw.fits(now))
      return [
        one("setting", t.page === undefined ? "改全稿设置" : "改页面设置", {
          old: plain(old),
          new: plain(now),
        }),
      ];
    return [...new Set([...Object.keys(old), ...Object.keys(now)])].map(k =>
      one(k === "notes" ? "notes" : "setting", k === "notes" ? "改讲稿" : "改页面设置", {
        lang: key!,
        keys: [k],
        old: plain(old[k]),
        new: plain(now[k]),
      }),
    );
  }
  if (key === undefined) {
    if (!all.some(x => x !== t && x.step.key === undefined && samePlace(x, t)))
      return [
        now === undefined
          ? one("delete", "删掉", { old: wholeWords(old) })
          : one("add", "加上", { new: wholeWords(now) }),
      ];
    return now === undefined ? [] : [one("order", "调前后")];
  }
  if (key === "table") {
    const [a, b] = [cellsOf(old), cellsOf(now)];
    if (a.length !== b.length || a.some((row, r) => row.length !== b[r]!.length))
      return [
        one("text", "改表格", {
          old: wholeWords({ table: old ?? [] }),
          new: wholeWords({ table: now ?? [] }),
        }),
      ];
    return a.flatMap((row, r) =>
      row.flatMap((cell, c) =>
        isDeepStrictEqual(cell, b[r]![c])
          ? []
          : [one("text", "改字", { cell: [r, c], old: plain(cell), new: plain(b[r]![c]) })],
      ),
    );
  }
  if (key === "bbox")
    return [
      isDeepStrictEqual(sizeOf(old), sizeOf(now)) ? one("move", "挪位置") : one("size", "改大小"),
    ];
  if (["tbox", "text", ...SHAPES].some(k => k === key) && plain(old) !== plain(now))
    return [one("text", "改字", { old: plain(old), new: plain(now) })];
  return [one("style", "改样式")];
}

function pagesDid({ before, after }: Turned): Did[] {
  const [was, now] = [before.map(pageName), after.map(pageName)];
  const one = (page: string | null, kind: Did["kind"], what: string): Did => ({
    page,
    layout: null,
    lang: "",
    block: PAGE,
    cell: null,
    kind,
    what,
    keys: [],
    old: "",
    new: "",
  });
  const made = now.filter(n => !was.includes(n)),
    gone = was.filter(n => !now.includes(n));
  const turned = !isDeepStrictEqual(
    was.filter(n => !gone.includes(n)),
    now.filter(n => !made.includes(n)),
  );
  return [
    ...made.map(n => one(n, "page-add", "加了一页")),
    ...gone.map(n => one(n, "page-del", "删了一页")),
    ...(turned ? [one(null, "page-order", "调了页的顺序")] : []),
  ];
}

function variantsDid({ page, from, to, old, new: made }: Varied, pages: Turned | undefined): Did[] {
  const one = (what: string): Did => ({
    page,
    layout: null,
    lang: "",
    block: PAGE,
    cell: null,
    kind: "variant",
    what,
    keys: [],
    old: "",
    new: "",
  });
  return [
    ...Object.keys(made).map(n => one(`加了方案 ${n}`)),
    ...(staysOn(pages, page) && from !== to ? [one(`换成用方案 ${to}`)] : []),
    ...Object.keys(old).map(n => one(`删了方案 ${n}`)),
  ];
}

export function didIn(patch: Patch): Did[] {
  const out: Did[] = [];
  for (const did of [
    ...patch.touches.flatMap(t => didTo(t, patch.touches)),
    ...(patch.pages ? pagesDid(patch.pages) : []),
  ]) {
    const styled =
      did.kind === "style" &&
      out.find(
        d =>
          d.kind === "style" &&
          d.page === did.page &&
          d.layout === did.layout &&
          d.block === did.block &&
          d.lang === did.lang,
      );
    if (styled) styled.keys.push(...did.keys);
    else out.push(did);
  }
  const named = out.map(did => {
    if (did.page === null) return did;
    const { page, n } = placeOfKey(did.page);
    return n === 1 ? did : { ...did, page, variant: n };
  });
  return [...named, ...(patch.variants ?? []).flatMap(v => variantsDid(v, patch.pages))];
}

type Glance = { history: History | null; undone: Set<string>; now: () => Now };

function glance(root: string): Glance {
  let now: Now | undefined;
  const seen = (history: History | null): Glance => ({
    history,
    undone: history ? undoneAsks(history) : new Set(),
    now: () => (now ??= lookNow(root)),
  });
  try {
    return seen(readHistory(root));
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return seen(null);
  }
}

function viewOf(root: string, turn: Turn, { history, undone, now } = glance(root)): View {
  const { ask, take, done } = turn,
    patch = done?.patch,
    checked = done && get(root, "checked", ask.id, CHECKED);
  const some =
      patch !== undefined &&
      !undone.has(ask.id) &&
      (patch.touches.length > 0 || patch.pages !== undefined || patch.variants !== undefined),
    undoable = some && askStands(root, askedIn(turn, patch));
  return {
    id: ask.id,
    thread: ask.thread.id,
    page: ask.page,
    said: ask.thread.msgs.at(-1)!.text,
    msgs: ask.thread.msgs.length,
    ts: ask.ts,
    to: ask.to ?? null,
    state: stateOf(turn),
    by: done?.by ?? take?.by ?? null,
    taken: take?.ts ?? null,
    finished: done?.ts ?? null,
    reply: done?.text ?? null,
    did: patch ? didIn(patch) : null,
    left: done?.left ?? [],
    layout:
      checked && patch && didIn(patch).length
        ? { found: checked.found, error: checked.error ?? null }
        : null,
    undone: undone.has(ask.id),
    stays:
      patch && history && undone.has(ask.id)
        ? (staysOf(root, askedIn(turn, patch), () => history, now) ?? null)
        : null,
    undoable,
    gone: some && !undoable,
  };
}

export function overview(root: string): { waiting: Omit<Waiter, "beat">[]; asks: View[] } {
  const seen = glance(root);
  return {
    waiting: live(root).map(({ beat: _, ...w }) => w),
    asks: turns(root).map(t => viewOf(root, t, seen)),
  };
}

export function askedOf(root: string, id: string): Asked {
  const turn = turns(root).find(t => t.ask.id === id),
    patch = turn?.done?.patch;
  if (!turn?.done || !patch)
    throw new Conflict("没有记下这一句改了什么，撤不了。要改回去就再写一句给 AI");
  return askedIn(turn, patch);
}
const askedIn = ({ ask, done }: Turn, patch: Patch): Asked => ({
  id: ask.id,
  ts: done!.ts,
  by: done!.by,
  said: ask.thread.msgs.at(-1)!.text,
  page: ask.page,
  patch,
  seen: done!.seen,
  taken: done!.taken,
});

export function unchecked(root: string): { ids: string[]; changed: boolean } {
  const seen = new Set(idsIn(root, "checked")),
    ids = idsIn(root, "done").filter(id => !seen.has(id));
  return { ids, changed: ids.some(id => pagesIn(root, id).length > 0) };
}

const pagesIn = (root: string, id: string) =>
  didIn(doneOf(root, id)?.patch ?? { touches: [], cuts: [] }).map(d => d.page);

export function noteLayout(
  root: string,
  ids: readonly string[],
  found: readonly string[],
  error?: string,
): void {
  for (const id of ids) {
    const pages = pagesIn(root, id),
      mine = found.filter(line =>
        pages.some(page => page === null || line.includes(` 页 ${page}（`)),
      );
    put(root, "checked", id, { ask: id, found: mine, ...(error === undefined ? {} : { error }) });
  }
}

export function rev(root: string): string {
  const asks = idsIn(root, "asks");
  const files = [REPLIES, join("review", "done.json"), ...(asks.length ? [HISTORY] : [])];
  const seen = [
    [...stamps(files.map(f => join(root, f)))],
    asks,
    idsIn(root, "taken"),
    idsIn(root, "done"),
    idsIn(root, "checked"),
    live(root).map(w => w.id),
  ];
  return seen.some(part => part.length) ? sha1(JSON.stringify(seen)) : "";
}
