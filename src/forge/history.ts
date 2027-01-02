import { existsSync } from "node:fs";
import { join } from "node:path";
import { BrokenFile } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { textAt } from "../deck/read.ts";
import { DECK_FILE, type Json, parseRaw, type Raw } from "./deck.ts";
import { patchForge } from "./format.ts";
import { NUMBERS, type Numbers } from "./numbers.ts";
import { layoutIn, movedPages, pagesNow, PAGES } from "./pages.ts";
import { PASTED } from "./paste.ts";
import { CUT, CUTS, PAGE, type Patch, PATCH, STEP, type Step, type Touch } from "./patch.ts";
import { CHANGED, chinese } from "./recorded.ts";
import {
  json,
  leaf,
  list,
  maybe,
  number,
  object,
  oneOf,
  raw,
  rawIn,
  rule,
  type Shape,
  type Shaped,
  source,
  text,
  textOrNull,
} from "./shape.ts";
import { type Group, groupsNow, keyInHistory, variantIn } from "./variants.ts";
import { WEB } from "./webtext.ts";

export const OPS = [
  "text",
  "bbox",
  "line",
  "fill",
  "set",
  "image",
  "add",
  "paste",
  "delete",
  "para-add",
  "para-del",
  "para-move",
  "row-add",
  "row-del",
  "row-move",
  "chart",
  "layout",
  "transition",
  "rename",
  "layout-add",
  "layout-copy",
  "layout-del",
  "page-add",
  "page-copy",
  "page-del",
  "page-order",
  "page-hide",
  "page-show",
  "page-section",
  "for",
  "page-for",
  "notes",
  "look",
  "variant-add",
  "variant-use",
  "variant-del",
  "variant-note",
  "variant-order",
  "web-text",
  "web-source",
] as const;
const RECORDED = [...OPS, "ai-undo", "restore", "take"] as const;
export type Op = (typeof OPS)[number];
export type Recorded = (typeof RECORDED)[number];

export type Change = Shaped<typeof CHANGE>;
export type Sheet = Shaped<typeof SHEET>;
export type History = {
  layoutNames: typeof AT_THE_TIME;
  applied: Change[];
  undone: Change[];
  unmade?: Change[];
};

export const HISTORY = join("review", "changes.json");

const AT_THE_TIME = "at the time";
export const TEXT_OPS: readonly Recorded[] = ["text", "para-add", "para-del", "para-move"];
export const JOINABLE: readonly Recorded[] = [
  "bbox",
  "fill",
  "set",
  "line",
  "for",
  "page-for",
  "look",
];
export const SHEETS: readonly Recorded[] = ["layout-add", "layout-copy", "layout-del"];
export const LISTS: readonly Recorded[] = ["page-add", "page-copy", "page-del", "page-order"];
export const HIDES: readonly Recorded[] = ["page-hide", "page-show"];
export const VARIED: readonly Recorded[] = [
  "variant-add",
  "variant-use",
  "variant-del",
  "variant-note",
  "variant-order",
];
export const WEBBED: readonly Recorded[] = ["web-text", "web-source"];
export const SHARING: readonly Recorded[] = [...HIDES, "page-section", "page-for", "transition"];
export const ON_PAGE: readonly Recorded[] = [
  ...SHARING,
  ...LISTS,
  ...VARIED,
  "ai-undo",
  "restore",
  "take",
];
export const PAGED: readonly Recorded[] = [
  "layout",
  "transition",
  "rename",
  ...SHEETS,
  ...LISTS,
  ...HIDES,
  ...VARIED,
  "page-section",
  "page-for",
  "look",
];
export const MARKS: readonly Recorded[] = ["for", "page-for"];
export const COUNTED: readonly Recorded[] = [...HIDES, "page-for"];
export const WHAT: Readonly<Record<Recorded, string>> = chinese(CHANGED);

const SHEET = object({
  body: raw,
  prev: textOrNull,
  next: textOrNull,
  of: maybe(text),
  first: maybe(oneOf([true])),
  cut: CUT,
});
const VARIANT = object({
  n: number,
  from: maybe(number),
  body: maybe(source),
  note: maybe(text),
  order: maybe(list(number)),
});
const COPIED = object({ value: PASTED, ids: list(text) });
const RENAMED = object({ was: text, from: maybe(json) });
const TURNED_BACK = object({ id: text, said: text, patch: PATCH });
const RESTORED = object({
  id: text,
  ts: text,
  page: maybe(text),
  kept: maybe(textOrNull),
  numbers: maybe(NUMBERS),
  left: maybe(list(text)),
  patch: PATCH,
});
const SEATS = list(
  leaf(
    "页和节的列表",
    (v): v is [page: string, section: string | null] =>
      Array.isArray(v) && v.length === 2 && text.fits(v[0]) && textOrNull.fits(v[1]),
  ),
);
const TAKEN = object({
  from: text,
  by: text,
  item: text,
  how: oneOf(["changed", "added", "dropped"]),
  side: oneOf(["theirs", "mine"]),
  number: maybe(number),
  title: maybe(text),
  deck: maybe(text),
  theirs: textOrNull,
  mine: maybe(textOrNull),
  kept: textOrNull,
  with: maybe(list(object({ item: text, theirs: text, mine: text }))),
  files: maybe(list(object({ theirs: text, mine: text, blob: text }))),
  variants: maybe(list(number)),
  numbers: maybe(NUMBERS),
  placed: maybe(object({ after: textOrNull, theirs: textOrNull, mine: textOrNull })),
  order: maybe(object({ theirs: SEATS, mine: maybe(SEATS) })),
  left: maybe(list(text)),
  patch: PATCH,
});
const SHEETED = object({ layout: text, sheet: SHEET });
const BODIED = object({ pages: object({ body: text }) });
const VARIANT_BODIED = object({ variants: object({ n: number, body: source }) });
const ON_WEB = object({ web: WEB });
const CARRIES = {
  "rename": ["rename", object({ layout: text, rename: RENAMED })],
  "layout-add": ["sheet", SHEETED],
  "layout-copy": ["sheet", SHEETED],
  "layout-del": ["sheet", SHEETED],
  "page-add": ["pages", BODIED],
  "page-copy": ["pages", object({ pages: object({ body: text, of: text }) })],
  "page-del": ["pages", BODIED],
  "page-order": ["pages", object({ pages: object({ moved: list(text) }) })],
  "variant-add": ["variants", VARIANT_BODIED],
  "variant-use": ["variants", object({ variants: object({ n: number, from: number }) })],
  "variant-del": ["variants", VARIANT_BODIED],
  "variant-note": ["variants", object({ variants: object({ n: number, note: text }) })],
  "variant-order": ["variants", object({ variants: object({ n: number, order: list(number) }) })],
  "paste": ["copied", object({ copied: maybe(COPIED) })],
  "ai-undo": ["ask", object({ ask: TURNED_BACK })],
  "restore": ["restore", object({ restore: RESTORED })],
  "take": ["take", object({ take: TAKEN })],
  "web-text": ["web", ON_WEB],
  "web-source": ["web", ON_WEB],
} as const satisfies Partial<Record<Recorded, readonly [part: string, shape: Shape<unknown>]>>;
export const CHANGE = rule(
  object({
    file: leaf(
      ` ${DECK_FILE} 或 pages/某页.forge`,
      (v): v is string => typeof v === "string" && isSource(v),
    ),
    layout: maybe(text),
    id: text,
    ts: text,
    by: text,
    op: oneOf(RECORDED),
    lang: text,
    block: text,
    steps: list(STEP),
    cuts: maybe(CUTS),
    batch: maybe(text),
    what: maybe(text),
    rename: maybe(RENAMED),
    sheet: maybe(SHEET),
    pages: maybe(PAGES),
    variants: maybe(VARIANT),
    copied: maybe(COPIED),
    ask: maybe(TURNED_BACK),
    restore: maybe(RESTORED),
    take: maybe(TAKEN),
    web: maybe(WEB),
    flaws: maybe(list(text)),
  }),
  c => {
    const kinds = Object.entries(CARRIES),
      own = kinds.find(([op]) => op === c.op)?.[1],
      extra = kinds
        .map(([, [part]]) => part)
        .find(part => part !== own?.[0] && c[part] !== undefined);
    if (extra) {
      const ops = kinds.filter(([, [part]]) => part === extra).map(([op]) => op);
      return { at: `的 ${extra} `, says: `多了，op 是 ${ops.join("、")} 时才写` };
    }
    return own?.[1].fault(c) ?? null;
  },
);

export const patchIn = (c: Change): Patch | undefined => (c.ask ?? c.restore ?? c.take)?.patch;
export const whole = (c: Change) =>
  c.op === "look" ||
  (c.restore !== undefined && c.restore.page === undefined) ||
  (c.take !== undefined && c.file === DECK_FILE);
export const isSource = (file: string) =>
  file === DECK_FILE || /^pages\/[^/\\]+\.forge$/.test(file);

export function wholeId(step: Step): string | undefined {
  const id = step.key === undefined ? ((step.new ?? step.old) as Raw).id : undefined;
  return typeof id === "string" ? id : undefined;
}

export function touchesIn(c: Change): readonly Touch[] {
  const page = c.file === DECK_FILE ? undefined : keyInHistory(c.file);
  return (
    patchIn(c)?.touches ??
    c.steps.map(step => ({ page, layout: c.layout, block: wholeId(step) ?? c.block, step }))
  );
}

export function heldBy(c: Change, forward: boolean): Json[] {
  const side = forward ? "new" : "old",
    bodies = [c.pages?.body, ...Object.values(patchIn(c)?.pages?.bodies ?? {})];
  return [
    ...touchesIn(c).map(({ block, step: { key, [side]: value = null } }) =>
      key === undefined ? value : { id: block, [key]: value },
    ),
    ...bodies.flatMap(text => (text === undefined ? [] : [rawIn(text)])),
    c.sheet?.body ?? null,
  ];
}

export function refile(history: History, moves: Record<string, string>): void {
  for (const c of [...history.applied, ...history.undone]) c.file = moves[c.file] ?? c.file;
}

const isBorn = (c: Change) => c.op === "layout-add" || c.op === "layout-copy";

export function relabelled(c: Change, to: (name: string) => string, near = to): Change {
  if (c.op === "rename") return c;
  const out = structuredClone(c),
    swap = (step: Step) => {
      for (const k of ["old", "new"] as const)
        if (typeof step[k] === "string") step[k] = to(step[k]);
    };
  if (out.layout !== undefined && c.op !== "layout-del") out.layout = to(out.layout);
  const body = out.pages?.body,
    used = body === undefined ? undefined : layoutIn(body);
  if (typeof used === "string" && to(used) !== used)
    out.pages!.body = patchForge(body!, { ...(JSON.parse(body!) as Raw), layout: to(used) });
  const redressed = (text: string): string => {
    const worn = layoutIn(text);
    return typeof worn === "string" && to(worn) !== worn
      ? patchForge(text, { ...(JSON.parse(text) as Raw), layout: to(worn) })
      : text;
  };
  if (out.variants?.body !== undefined) out.variants.body = redressed(out.variants.body);
  for (const bodies of [
    out.pages?.variants?.bodies ?? {},
    ...(patchIn(out)?.variants ?? []).flatMap(v => [v.old, v.new]),
  ])
    for (const [n, text] of Object.entries(bodies)) bodies[n] = redressed(text);
  if (c.op === "layout") out.steps.forEach(swap);
  for (const t of patchIn(out)?.touches ?? []) {
    if (t.layout !== undefined) t.layout = to(t.layout);
    if (t.block === PAGE && t.step.key === "layout") swap(t.step);
  }
  if (out.sheet)
    for (const k of ["prev", "next", "of"] as const)
      if (typeof out.sheet[k] === "string") out.sheet[k] = near(out.sheet[k]);
  return out;
}

function namedAtTheTime(list: Change[], ahead: boolean): Change[] {
  const out = [...list];
  for (const [k, r] of [...out.entries()].reverse()) {
    if (!r.rename) continue;
    const [have, was] = ahead ? [r.rename.was, r.layout!] : [r.layout!, r.rename.was];
    for (let j = k - 1; j >= 0; j--) {
      const c = out[j]!,
        own = c.layout === have;
      if (own && ahead && isBorn(c)) break;
      out[j] = relabelled(c, name => (name === have ? was : name));
      if (own && ahead && c.op === "layout-del") out[j]!.layout = was;
      if (own && (ahead ? c.op === "layout-del" : isBorn(c))) break;
    }
  }
  return out;
}

export const bothWays = (history: History) => [...history.applied, ...history.undone];

export function orderIn(applied: readonly Change[]): Record<string, number[]> {
  const all: Record<string, number[]> = {};
  for (const c of applied) if (c.op === "variant-order") all[pageName(c.file)] = c.variants!.order!;
  return all;
}

export type Said = { by: string; ts: string; note: string };
export function saidIn(applied: readonly Change[]): Record<string, Record<number, Said>> {
  const all: Record<string, Record<number, Said>> = {};
  for (const c of applied) {
    if (c.op !== "variant-add" && c.op !== "variant-note") continue;
    const { n, note = "" } = c.variants!,
      page = (all[pageName(c.file)] ??= {});
    page[n] =
      c.op === "variant-add"
        ? { by: c.by, ts: c.ts, note }
        : { ...(page[n] ?? { by: "", ts: "" }), note };
  }
  return all;
}

function orderNow(root: string): Record<string, number[]> {
  try {
    return orderIn(readHistory(root).applied);
  } catch (e) {
    if (e instanceof BrokenFile) return {};
    throw e;
  }
}
export const groupsShown = (root: string, order = orderNow(root)): Record<string, Group> =>
  groupsNow(root, pagesNow(root), order);

export function readHistory(root: string): History {
  const path = join(root, HISTORY);
  return atHome(pagesNow(root), historyIn(existsSync(path) ? textAt(path) : undefined));
}

function atHome(here: readonly string[], history: History): History {
  for (const c of [...history.applied, ...history.undone])
    if (!variantIn(c.file)) c.file = movedPages([c.file], here)[c.file] ?? c.file;
  return history;
}

export function historyIn(text: string | undefined): History {
  if (text === undefined) return { layoutNames: AT_THE_TIME, applied: [], undone: [] };
  const data = parseRaw(text, HISTORY),
    { applied, undone, unmade = [] } = data;
  if (![applied, undone, unmade].every(Array.isArray))
    throw new BrokenFile(`${HISTORY} 写坏了，要写成 {"applied": […], "undone": […]}`);
  const history: History = {
    ...data,
    layoutNames: AT_THE_TIME,
    applied: changesIn(applied as Json[], "applied", "撤销"),
    undone: changesIn(undone as Json[], "undone", "重做"),
    ...(data.unmade === undefined ? {} : { unmade: changesIn(unmade as Json[], "unmade", "点名") }),
  };
  return data.layoutNames === AT_THE_TIME
    ? history
    : {
        ...history,
        applied: namedAtTheTime(history.applied, false),
        undone: namedAtTheTime(history.undone, true),
      };
}

function changesIn(entries: readonly Json[], where: keyof History, verb: string): Change[] {
  return entries.map((entry, k) => {
    if (CHANGE.fits(entry)) return entry;
    const { at, says } = CHANGE.fault(entry)!;
    throw new BrokenFile(
      `${HISTORY} 写坏了：${where} 里第 ${k + 1} 条${at}${says}。把这一条改好再试；改不好就删掉这一条，那处改动以后不能${verb}，稿子不变`,
    );
  });
}

export const isCopying = ({ pages, sheet, variants, copied }: Change) =>
  (pages?.of ?? sheet?.of ?? variants?.from ?? copied) !== undefined;

export function bornAt({ id, ts }: Change): number {
  return /^c[0-9a-z]{10}$/.test(id) ? parseInt(id.slice(1, -2), 36) : Date.parse(ts);
}

export const numbersIn = (applied: readonly Pick<Change, "take" | "restore">[]): Numbers => [
  ...new Map(
    applied
      .flatMap(({ take, restore }) => (take ?? restore)?.numbers ?? [])
      .map(one => [one.page, one]),
  ).values(),
];

export const SEEN = object({ id: textOrNull });

export type Seen = Shaped<typeof SEEN>;

export function lastIn({ applied }: Pick<History, "applied">): Seen {
  return { id: applied.at(-1)?.id ?? null };
}

export function addedSince(applied: readonly Change[], { id }: Seen): readonly Change[] {
  const at = applied.findIndex(c => c.id === id);
  if (at >= 0) return applied.slice(at + 1);
  return id === null ? applied : applied.filter(c => c.id > id);
}

export function undoneAsks(history: History): Set<string> {
  return new Set(history.applied.flatMap(c => (c.ask ? [c.ask.id] : [])));
}
