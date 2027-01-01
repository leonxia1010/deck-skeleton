import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { fileless, inOrder, placed } from "./lineup.ts";
import { BadRequest, BrokenFile, DeckError, plainMessage } from "../deck/error.ts";
import { keepIn, linkedOut, strays } from "../deck/assets.ts";
import { reviewFile, storedImage, strictBase64, write } from "../deck/edit.ts";
import { pageName } from "../deck/names.ts";
import { langName } from "../deck/build.ts";
import { Conflict } from "../deck/pages.ts";
import { textAt } from "../deck/read.ts";
import { sha1 } from "../deck/serve.ts";
import { blockType } from "../pptx/schema.ts";
import {
  audiences,
  noteAudiences,
  readerNames,
  readersOf,
  readerWords,
  type Version,
  versionList,
  whyNotFor,
} from "./audience.ts";
import { isPage, movedOn, swapFiles, whyNoArchive } from "./archive.ts";
import {
  chartAfter,
  type ChartEdit,
  chartIn,
  chartWhat,
  malformed,
  twinOf,
  whyNotChart,
} from "./chart-edit.ts";
import { configOf, DECK_FILE, idMaker, type Json, type Raw } from "./deck.ts";
import { formatForge, likeIn, patchForge } from "./format.ts";
import { type Frame, frameOf, isFrame, lineTo, reachOf, reframe } from "./frame.ts";
import { LOOKS, PHOTO, SAMPLES } from "./kit.ts";
import { dressedIn } from "./kitfit.ts";
import { addedWhat, idsWithin, NEW, type New, newBlock } from "./newblock.ts";
import { NUMBERS, seatsAt } from "./numbers.ts";
import { TOO_FAR, tooFar } from "./offpage.ts";
import {
  idsFor,
  type Origin,
  type Pasted,
  PASTED,
  piecesFor,
  slotsOf,
  whyNotPaste,
} from "./paste.ts";
import {
  layoutIn,
  leftOver,
  movedPages,
  namesUsed,
  newPage,
  pagesLabel,
  pagesNow,
  pagesSeen,
  PAGES,
  photoBack,
  photoFor,
  photoGone,
  readPages,
  rewindPages,
  turnedList,
  writePages,
  type Pages,
  type Placed,
  type Written,
} from "./pages.ts";
import {
  type Cut,
  CUT,
  cutOf,
  type Cuts,
  CUTS,
  type Files,
  inverse,
  narrowed,
  neighbours,
  PAGE,
  type Patch,
  PATCH,
  spliced,
  staysOn,
  STEP,
  type Step,
  type Touch,
  turned as turnedCut,
  type Varied,
} from "./patch.ts";
import {
  isLines,
  rowIn,
  rowOut,
  shiftOf,
  spansIn,
  strayed,
  tearsSpan,
  type Trail,
} from "./rows.ts";
import {
  json,
  leaf,
  list,
  maybe,
  number,
  object,
  oneOf,
  raw,
  rule,
  type Shaped,
  source,
  text,
  textOrNull,
} from "./shape.ts";
import { flawsOf, flawsTurned, mustStand, stateNow, swapped } from "./stands.ts";
import { movedWhole, remarked, sectionName } from "./sections.ts";
import { STYLES } from "./style.ts";
import { isTransition, TRANSITION_NAMES, transitionName } from "./transition.ts";
import {
  CHANGED,
  chinese,
  LABELS,
  NONE,
  PARTS,
  PLACES,
  recorded,
  SAID,
  SOMEONE,
  TAKEN as TOOK,
} from "./recorded.ts";
import { barTo, countAgain, revivedBy } from "./recount.ts";
import { blockFaults, posterFault } from "./uses.ts";
import {
  absent,
  align,
  bodiesOf,
  dropBodies,
  type Group,
  groupOf,
  groupsNow,
  isShared,
  keyAt,
  keyInHistory,
  keyOf,
  pageOf,
  placeAt,
  placeOfKey,
  putBodies,
  recordFiles,
  recordOf,
  type Uses,
  usesNow,
  variantFile,
  variantFiles,
  variantIn,
  writeUse,
} from "./variants.ts";
import { HTML, onDisk, withPage, wrongFile } from "./webfile.ts";
import {
  flipped,
  htmlAt,
  lifted,
  lineCut,
  linesIn,
  takenBack,
  type Web,
  WEB,
  webState,
  type WebState,
  wordsIn,
} from "./webtext.ts";
import { textsOf } from "./webline.ts";

const OPS = [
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
type Op = (typeof OPS)[number];
type Recorded = (typeof RECORDED)[number];

export type Where = { file: string; layout?: string };
export type Part =
  | { kind: "page"; file: string }
  | { kind: "master" }
  | { kind: "layout"; name: string };
export type Change = Shaped<typeof CHANGE>;
type Sheet = Shaped<typeof SHEET>;
export type History = {
  layoutNames: typeof AT_THE_TIME;
  applied: Change[];
  undone: Change[];
  unmade?: Change[];
};
type Cell = [row: number, column: number];
type Edit = Where & {
  rev: string;
  lang: string;
  id: string;
  ids?: string[];
  op: Op;
  key?: string;
  value?: Json;
  at?: number;
  to?: number;
  cell?: Cell;
  src?: string;
  data?: string;
  name?: string;
  by: string;
  join?: string;
  batch?: string;
  what?: string;
  revs?: Record<string, string>;
  pages?: string[];
  after?: string;
  of?: string;
  kit?: string;
  moved?: string[];
  under?: string;
  n?: number;
  note?: string;
  added?: string;
  html?: string;
  was?: string;
  seen?: string[][];
};
export type Doc = {
  file: string;
  key: string;
  part: Part;
  rev: string;
  text: string;
  raw: Raw;
  langs: string[];
};
type Spot = { list: Raw[]; k: number; in?: string };

export const HISTORY = join("review", "changes.json");
const NOTES = join("review", "changes.md");
const AT_THE_TIME = "at the time";
const TEXT_OPS: readonly Recorded[] = ["text", "para-add", "para-del", "para-move"];
export const JOINABLE: readonly Recorded[] = [
  "bbox",
  "fill",
  "set",
  "line",
  "for",
  "page-for",
  "look",
];
const SHEETS: readonly Recorded[] = ["layout-add", "layout-copy", "layout-del"];
const LISTS: readonly Recorded[] = ["page-add", "page-copy", "page-del", "page-order"];
const HIDES: readonly Recorded[] = ["page-hide", "page-show"];
const VARIED: readonly Recorded[] = [
  "variant-add",
  "variant-use",
  "variant-del",
  "variant-note",
  "variant-order",
];
const WEBBED: readonly Recorded[] = ["web-text", "web-source"];
const SHARING: readonly Recorded[] = [...HIDES, "page-section", "page-for", "transition"];
const ON_PAGE: readonly Recorded[] = [
  ...SHARING,
  ...LISTS,
  ...VARIED,
  "ai-undo",
  "restore",
  "take",
];
const PAGED: readonly Recorded[] = [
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
const MARKS: readonly Recorded[] = ["for", "page-for"];
const COUNTED: readonly Recorded[] = [...HIDES, "page-for"];
const WHAT: Readonly<Record<Recorded, string>> = chinese(CHANGED);
const ROW_VERB: Partial<Record<Op, string>> = {
  "row-add": "加",
  "row-del": "删",
  "row-move": "挪",
};
const CLASH = Symbol("clash");
export const SHAPES = [
  "rect",
  "circle",
  "ellipse",
  "trapezoid",
  "chevron",
  "home_plate",
  "arrow",
  "arc",
  "barc",
  "pie",
];
const KEPT = 16;
const NOTE_LIST = list(
  object({
    text: rule(text, t => (t.trim() ? null : { at: "", says: "是空的，要删这一条就不写它" })),
    for: maybe(list(text)),
  }),
);
const READERS = leaf(
  '给谁看的列表，如 ["internal"]；都能看写 null',
  (v): v is string[] | null =>
    v === null || (Array.isArray(v) && v.length > 0 && v.every(a => typeof a === "string")),
);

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
    const ops = {
      rename: ["rename"] as readonly Recorded[],
      sheet: SHEETS,
      pages: LISTS,
      variants: VARIED,
      copied: ["paste"] as readonly Recorded[],
      ask: ["ai-undo"] as readonly Recorded[],
      restore: ["restore"] as readonly Recorded[],
      take: ["take"] as readonly Recorded[],
      web: WEBBED,
    };
    const extra = (
      ["rename", "sheet", "pages", "variants", "copied", "ask", "restore", "take", "web"] as const
    ).find(k => c[k] !== undefined && !ops[k].includes(c.op));
    if (extra) return { at: `的 ${extra} `, says: `多了，op 是 ${ops[extra].join("、")} 时才写` };
    return c.op === "rename"
      ? object({ layout: text, rename: RENAMED }).fault(c)
      : c.op === "ai-undo"
        ? object({ ask: TURNED_BACK }).fault(c)
        : c.op === "restore"
          ? object({ restore: RESTORED }).fault(c)
          : c.op === "take"
            ? object({ take: TAKEN }).fault(c)
            : SHEETS.includes(c.op)
              ? object({ layout: text, sheet: SHEET }).fault(c)
              : c.op === "variant-use"
                ? object({ variants: object({ n: number, from: number }) }).fault(c)
                : c.op === "variant-note"
                  ? object({ variants: object({ n: number, note: text }) }).fault(c)
                  : c.op === "variant-order"
                    ? object({ variants: object({ n: number, order: list(number) }) }).fault(c)
                    : VARIED.includes(c.op)
                      ? object({ variants: object({ n: number, body: source }) }).fault(c)
                      : c.op === "page-order"
                        ? object({ pages: object({ moved: list(text) }) }).fault(c)
                        : c.op === "page-copy"
                          ? object({ pages: object({ body: text, of: text }) }).fault(c)
                          : LISTS.includes(c.op)
                            ? object({ pages: object({ body: text }) }).fault(c)
                            : WEBBED.includes(c.op)
                              ? object({ web: WEB }).fault(c)
                              : null;
  },
);

export const patchIn = (c: Change): Patch | undefined => (c.ask ?? c.restore ?? c.take)?.patch;
const whole = (c: Change) =>
  c.op === "look" ||
  (c.restore !== undefined && c.restore.page === undefined) ||
  (c.take !== undefined && c.file === DECK_FILE);
const isSource = (file: string) => file === DECK_FILE || /^pages\/[^/\\]+\.forge$/.test(file);
const isRaw = (v: Json | null | undefined): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b);

export function partOf(at: Where): Part {
  if (at.file !== DECK_FILE) return { kind: "page", file: at.file };
  return at.layout === undefined ? { kind: "master" } : { kind: "layout", name: at.layout };
}

function partName(part: Part): string {
  const aside = part.kind === "page" ? variantIn(part.file) : null;
  return aside
    ? recorded(PLACES.variant, { name: aside.page, n: aside.n })
    : part.kind === "page"
      ? pageName(part.file)
      : part.kind === "master"
        ? recorded(PLACES.master)
        : recorded(PLACES.layout, { name: part.name });
}

function placeOf(part: Part): string {
  return part.kind === "page"
    ? part.file
    : part.kind === "master"
      ? `${DECK_FILE} 的母版`
      : `${DECK_FILE} 的版式「${part.name}」`;
}

const label = (part: Part, lang: string, id: string) => `${placeOf(part)} 的 ${lang} 里的块 ${id}`;
const whereOf = (part: Part): Where =>
  part.kind === "page"
    ? { file: part.file }
    : part.kind === "master"
      ? { file: DECK_FILE }
      : { file: DECK_FILE, layout: part.name };

export function revOf(file: string, text: string, uses: Uses): string {
  const n = file === DECK_FILE ? 1 : placeAt(file, uses).n;
  return n === 1 ? sha1(text) : `${sha1(text)}~${n}`;
}

export class Shown {
  private readonly texts = new Map<string, Map<string, string>>();

  constructor(private readonly root: string) {}

  keep(file: string, text: string): string {
    const uses = usesNow(this.root),
      rev = revOf(file, text, uses),
      key = pageKey(file, uses);
    const kept = this.texts.get(key) ?? new Map<string, string>();
    kept.delete(rev);
    kept.set(rev, text);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
    this.texts.set(key, kept);
    return rev;
  }

  text(file: string, rev: string): string | undefined {
    return this.texts.get(pageKey(file, usesNow(this.root)))?.get(rev);
  }

  held(): () => void {
    const kept = [...this.texts].map(([name, texts]) => [name, new Map(texts)] as const);
    return () => {
      this.texts.clear();
      for (const [name, texts] of kept) this.texts.set(name, texts);
    };
  }
}

export function parseRaw(text: string, file: string): Raw {
  let data: Json;
  try {
    data = JSON.parse(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    throw new BrokenFile(`${file} 写坏了，不是合法的 JSON（${e.message}）。改好以后再试`);
  }
  if (!isRaw(data)) throw new BrokenFile(`${file} 最外层要是 {…}`);
  return data;
}

export function deckRaw(root: string): Raw {
  return parseRaw(textAt(join(root, DECK_FILE)), DECK_FILE);
}

function langsOf(root: string): string[] {
  const langs = deckRaw(root).langs;
  return Array.isArray(langs) ? langs.filter((l): l is string => typeof l === "string") : [];
}

function layoutsIn(raw: Raw): string[] {
  return isRaw(raw.layouts) ? Object.keys(raw.layouts) : [];
}

function forgeFiles(root: string): string[] {
  return [DECK_FILE, ...pagesNow(root)];
}

type Seats = {
  of: (c: Pick<Change, "file" | "op">) => string;
  held: (file: string, op: Recorded) => string;
};

function seatsNow(root: string): Seats {
  const uses = usesNow(root),
    home = new Map(pagesNow(root).map(f => [pageName(f), f]));
  return {
    of: ({ file, op }) => {
      if (file === DECK_FILE || ON_PAGE.includes(op)) return file;
      const { page, n } = placeAt(file, () => 1);
      return uses(page) === n ? (home.get(page) ?? file) : variantFile(page, n);
    },
    held: (file, op) => {
      if (file === DECK_FILE || ON_PAGE.includes(op)) return file;
      const { page, n } = placeAt(file, uses);
      return n === 1 ? (home.get(page) ?? file) : variantFile(page, n);
    },
  };
}

function checkFile(root: string, file: string): void {
  if (!isSource(file)) throw new BadRequest(`file 要写 ${DECK_FILE} 或 pages/某页.forge`);
  if (!existsSync(join(root, file))) throw new Conflict(`${file} 不在了，等页面换上新内容再改`);
}

function load(root: string, at: Where, shown: Shown): Doc {
  checkFile(root, at.file);
  const text = textAt(join(root, at.file));
  return {
    file: at.file,
    key: pageKey(at.file, usesNow(root)),
    part: partOf(at),
    rev: shown.keep(at.file, text),
    text,
    raw: parseRaw(text, at.file),
    langs: langsOf(root),
  };
}

function recut(
  doc: Doc,
  cut: Cut,
  forward: boolean,
  alike: (a: Json, b: Json) => boolean = same,
): string {
  const turn = forward ? cut : turnedCut(cut),
    text = spliced(doc.text, turn);
  try {
    if (text !== null && alike(JSON.parse(text), doc.raw)) return text;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  return patchForge(doc.text, doc.raw, likeIn(turn.laid?.new ?? []));
}

const pageKey = (file: string, uses: Uses) => (file === DECK_FILE ? "" : keyAt(file, uses));

function putBack(cuts: Cuts, forward: boolean): (doc: Doc) => string {
  const byPage = new Map(cuts.map(c => [c.page ?? "", c.cut]));
  return doc => {
    const cut = byPage.get(doc.key);
    return cut ? recut(doc, cut, forward, isDeepStrictEqual) : patchForge(doc.text, doc.raw);
  };
}

function cutIn(key: string, before: string, after: string): Cuts[number] {
  return { ...(key ? { page: key } : {}), cut: cutOf(before, after) };
}

function readable(root: string, file: string, shown: Shown): Doc[] {
  try {
    return [load(root, { file }, shown)];
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return [];
  }
}

function aligned(root: string, docs: readonly Doc[], shown: Shown): Doc[] {
  return docs
    .filter(d => d.part.kind === "page" && !variantIn(d.file))
    .flatMap(page =>
      variantFiles(root, pageName(page.file)).flatMap(file => {
        const known = docs.find(d => d.file === file),
          doc = known ?? readable(root, file, shown)[0];
        return doc && align(page.raw, doc.raw) && !known ? [doc] : [];
      }),
    );
}

function store(root: string, doc: Doc, shown: Shown, text = patchForge(doc.text, doc.raw)): string {
  keepIn(root, [doc.file]);
  write(join(root, doc.file), text);
  return shown.keep(doc.file, text);
}

function blocksOf(raw: Raw, part: Part, lang: string): Raw[] | null {
  const holder =
    part.kind === "page"
      ? raw[lang]
      : part.kind === "master"
        ? raw.master
        : isRaw(raw.layouts)
          ? raw.layouts[part.name]
          : undefined;
  const list = isRaw(holder) ? (part.kind === "page" ? holder.blocks : holder[lang]) : undefined;
  return Array.isArray(list) ? (list as Raw[]) : null;
}

function find(list: Raw[] | null, id: string, parent?: string): Spot | null {
  for (const [k, b] of (list ?? []).entries()) {
    if (!isRaw(b)) continue;
    if (b.id === id) return { list: list!, k, in: parent };
    const got = Array.isArray(b.group) ? find(b.group as Raw[], id, b.id as string) : null;
    if (got) return got;
  }
  return null;
}

export function blockIn(doc: Doc, lang: string, id: string): Raw | undefined {
  const spot = find(blocksOf(doc.raw, doc.part, lang), id);
  return spot?.list[spot.k];
}

type Stray = (now: Json[], from: Json[], to: Json[]) => boolean;
const anywhere: Stray = () => false;

function merge(
  now: Json | undefined,
  from: Json | undefined,
  to: Json | undefined,
  stray: Stray = strayed,
): Json | undefined | typeof CLASH {
  if (isLines(now) && isLines(from) && isLines(to) && stray(now, from, to)) return CLASH;
  if (same(now, from)) return to;
  if (
    Array.isArray(now) &&
    Array.isArray(from) &&
    Array.isArray(to) &&
    now.length === from.length &&
    from.length === to.length
  ) {
    const out: Json[] = [];
    for (const [k, x] of now.entries()) {
      const got = same(from[k], to[k]) ? x : merge(x, from[k], to[k], anywhere);
      if (got === CLASH || got === undefined) return CLASH;
      out.push(got);
    }
    return out;
  }
  if (isRaw(now) && isRaw(from) && isRaw(to)) {
    const out: Raw = { ...now };
    for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (same(from[k], to[k])) continue;
      const got = mergeKey(k, now[k], from[k], to[k], stray);
      if (got === CLASH) return CLASH;
      if (got === undefined) delete out[k];
      else out[k] = got;
    }
    return out;
  }
  return CLASH;
}

function noteAt(notes: readonly Json[], note: Json, k: number): number {
  for (const alike of [same, (a: Json, b: Json) => isRaw(a) && isRaw(b) && a.text === b.text]) {
    const hits = notes.flatMap((x, at) => (alike(x, note) ? [at] : []));
    if (hits.includes(k)) return k;
    if (hits.length) return hits.length === 1 ? hits[0]! : -1;
  }
  return -1;
}

function mergeNotes(
  now: Json | undefined,
  from: Json | undefined,
  to: Json | undefined,
): Json | undefined | typeof CLASH {
  if (same(now, from)) return to;
  if (
    !Array.isArray(now) ||
    !Array.isArray(from) ||
    !Array.isArray(to) ||
    from.length !== to.length
  )
    return CLASH;
  const out = [...now],
    taken = new Set<number>();
  for (const [k, note] of from.entries()) {
    if (same(note, to[k])) continue;
    const at = noteAt(now, note, k),
      got = at < 0 || taken.has(at) ? CLASH : merge(now[at], note, to[k]);
    if (got === CLASH || got === undefined) return CLASH;
    taken.add(at);
    out[at] = got;
  }
  return out;
}

const mergeKey = (key: string, ...sides: Parameters<typeof merge>) =>
  (key === "notes" ? mergeNotes : merge)(...sides);

function putAfter(o: Raw, prev: string | null, key: string, value: Json): void {
  const rest = Object.entries(o).filter(([k]) => k !== key),
    at = rest.findIndex(([k]) => k === prev) + 1;
  for (const k of Object.keys(o)) delete o[k];
  Object.assign(o, Object.fromEntries(rest.toSpliced(at, 0, [key, value])));
}

function slotFor(list: Raw[], step: Step): number {
  const at = (id: string | null | undefined) =>
    typeof id === "string" ? list.findIndex(b => isRaw(b) && b.id === id) : -1;
  if (at(step.next) >= 0) return at(step.next);
  if (at(step.prev) >= 0) return at(step.prev) + 1;
  if (step.prev === null) return 0;
  if (step.next === null) return list.length;
  return Math.min(step.at ?? list.length, list.length);
}

function wholeId(step: Step): string | undefined {
  const id = step.key === undefined ? ((step.new ?? step.old) as Raw).id : undefined;
  return typeof id === "string" ? id : undefined;
}

const placeOn = (
  page: string | undefined,
  layout: string | undefined,
  block: string,
  lang: string,
  key: string,
) => JSON.stringify([page ?? null, layout ?? null, block, lang, key]);

export function touchesIn(c: Change): readonly Touch[] {
  const page = c.file === DECK_FILE ? undefined : keyInHistory(c.file);
  return (
    patchIn(c)?.touches ??
    c.steps.map(step => ({ page, layout: c.layout, block: wholeId(step) ?? c.block, step }))
  );
}

function heldBy(c: Change, forward: boolean): Json[] {
  const side = forward ? "new" : "old",
    bodies = [c.pages?.body, ...Object.values(patchIn(c)?.pages?.bodies ?? {})];
  return [
    ...touchesIn(c).map(({ block, step: { key, [side]: value = null } }) =>
      key === undefined ? value : { id: block, [key]: value },
    ),
    ...bodies.flatMap(text => (text === undefined ? [] : [parsed(text)])),
    c.sheet?.body ?? null,
  ];
}

export type Trails = (place: string) => Trail | undefined;

export function trailsIn(changes: readonly Change[]): (after: string) => Trails {
  const lists = new Map<
    string,
    { id: string; list: Json[]; shift: ReturnType<typeof shiftOf> | null }[]
  >();
  const keep = (id: string, place: string, list: Json | undefined): void => {
    if (!isLines(list)) return;
    const past = lists.get(place) ?? [],
      last = past.at(-1);
    past.push({ id, list, shift: last ? shiftOf(last.list, list) : null });
    lists.set(place, past);
  };
  for (const c of changes.toSorted((a, b) => (a.id < b.id ? -1 : 1)))
    for (const { page, layout, block, step } of touchesIn(c))
      for (const side of ["old", "new"] as const) {
        for (const [key, value] of step.key === undefined
          ? Object.entries((step[side] ?? {}) as Raw)
          : [[step.key, step[side]] as const])
          keep(c.id, placeOn(page, layout, block, step.lang, key), value);
      }
  return after => place => {
    const later = lists.get(place)?.filter(x => x.id > after) ?? [];
    return later.length
      ? {
          first: later[0]!.list,
          last: later.at(-1)!.list,
          shifts: later.slice(1).map(x => x.shift!),
        }
      : undefined;
  };
}

const NO_TRAILS: Trails = () => undefined;

export function apply(
  doc: Doc,
  id: string,
  steps: readonly Step[],
  forward: boolean,
  moved: (lang: string) => string,
  trails = NO_TRAILS,
  redoing = forward,
): Step[] {
  const page = doc.part.kind === "page" ? doc.key : undefined,
    layout = doc.part.kind === "layout" ? doc.part.name : undefined;
  const [from, to] = forward ? (["old", "new"] as const) : (["new", "old"] as const);
  const placed = [...steps];
  for (const step of forward ? steps : [...steps].reverse()) {
    const blocks = blocksOf(doc.raw, doc.part, step.lang);
    const spot = find(blocks, wholeId(step) ?? id);
    const block = id === PAGE ? doc.raw : spot?.list[spot.k];
    if (step.key !== undefined) {
      const node = id === PAGE && step.lang ? doc.raw[step.lang] : block;
      const trail = trails(placeOn(page, layout, id, step.lang, step.key));
      const got = isRaw(node)
        ? mergeKey(
            step.key,
            node[step.key],
            step[from],
            step[to],
            redoing ? anywhere : (now, was, want) => strayed(now, was, want, trail),
          )
        : CLASH;
      if (
        got === CLASH ||
        (redoing &&
          step.key !== "notes" &&
          isLines(got) &&
          isLines(step[from]) &&
          isLines(step[to]) &&
          strayed(got, step[to], step[from], trail))
      )
        throw new Conflict(moved(step.lang));
      const o = node as Raw,
        { key, prev } = step;
      if (got === undefined) delete o[key];
      else if (prev === null || (prev !== undefined && prev in o)) putAfter(o, prev, key, got);
      else if (key in o || o !== doc.raw) o[key] = got;
      else putAfter(o, null, key, got);
      continue;
    }
    if (!same(block, step[from])) throw new Conflict(moved(step.lang));
    if (spot && step[to] === undefined)
      placed[steps.indexOf(step)] = { ...step, at: spot.k, ...neighbours(spot.list, spot.k) };
    if (spot) spot.list.splice(spot.k, 1);
    if (step[to] === undefined) continue;
    const parent =
      step.in === undefined
        ? blocks
        : (blockIn(doc, step.lang, step.in)?.group as Raw[] | undefined);
    if (!parent) throw new Conflict(moved(step.lang));
    parent.splice(slotFor(parent, step), 0, step[to] as Raw);
  }
  return placed;
}

export function onTop(doc: Doc, id: string, step: Step): Step {
  const block = id === PAGE ? doc.raw : blockIn(doc, step.lang, wholeId(step) ?? id);
  const node =
    step.key === undefined ? undefined : id === PAGE && step.lang ? doc.raw[step.lang] : block;
  const { old: _, ...rest } = step,
    old = step.key === undefined ? block : isRaw(node) ? node[step.key] : undefined;
  return { ...rest, ...(old === undefined ? {} : { old }) };
}

function keyStep(lang: string, block: Raw, key: string, value: Json): Step {
  return key in block ? { lang, key, old: block[key]!, new: value } : { lang, key, new: value };
}

function turnStep(lang: string, node: Raw, key: string, value: Json | undefined): Step {
  if (value !== undefined) return keyStep(lang, node, key, value);
  const keys = Object.keys(node);
  return { lang, key, prev: keys[keys.indexOf(key) - 1] ?? null, old: node[key]! };
}

function synced(doc: Doc, edit: Edit, block: Raw, key: string, value: Json): Step[] {
  const twins = doc.langs
    .filter(l => l !== edit.lang)
    .flatMap(l => {
      const twin = blockIn(doc, l, edit.id);
      return twin && same(twin[key], block[key]) ? [keyStep(l, twin, key, value)] : [];
    });
  return [keyStep(edit.lang, block, key, value), ...twins];
}

function pictureSteps(doc: Doc, edit: Edit, block: Raw, src: string): Step[] {
  return synced(doc, edit, block, "image", src).flatMap(step => {
    const turned = blockIn(doc, step.lang, edit.id)!;
    return [
      step,
      ...("vector" in turned && !same(turned.image, src)
        ? [turnStep(step.lang, turned, "vector", undefined)]
        : []),
    ];
  });
}

function styleSteps(doc: Doc, edit: Edit, block: Raw, deck: Raw): Step[] {
  const { what, on, read, write } = STYLES[edit.key!]!,
    value = edit.value!,
    kind = blockType(block);
  if (!on.some(k => k === kind)) throw new Conflict(`块 ${edit.id} 不能${what}`);
  if (kind === "line" && value === null)
    throw new Conflict("线不能没有颜色。要去掉整条线，用 delete");
  const styles = isRaw(deck.styles) ? deck.styles : {},
    now = read(block, styles);
  return [edit.lang, ...doc.langs.filter(l => l !== edit.lang)].flatMap(lang => {
    const twin = lang === edit.lang ? block : blockIn(doc, lang, edit.id);
    if (!twin || blockType(twin) !== kind || read(twin, styles) !== now) return [];
    return Object.entries(write(twin, value, styles)).map(([key, to]) =>
      keyStep(lang, twin, key, to),
    );
  });
}

function frameSteps(doc: Doc, edit: Edit, block: Raw, to: Frame): Step[] {
  const from = frameOf(block);
  if (!from) throw new Conflict(`块 ${edit.id} 没有能算出来的位置，挪不了`);
  return [edit.lang, ...doc.langs.filter(l => l !== edit.lang)].flatMap(lang => {
    const twin = lang === edit.lang ? block : blockIn(doc, lang, edit.id);
    if (!twin || (twin !== block && !same(frameOf(twin), from))) return [];
    return Object.entries(reframe(twin, from, to)).map(([key, value]) =>
      keyStep(lang, twin, key, value),
    );
  });
}

function textKey(block: Raw): string {
  if ("tbox" in block) return "tbox";
  if ("preset" in block) return "text";
  const shape = SHAPES.find(k => k in block);
  if (!shape) throw new Conflict(`块 ${block.id} 不是字也不是形状，没有字能改`);
  return shape;
}

function isText(v: Json | undefined): boolean {
  if (typeof v === "string") return true;
  if (Array.isArray(v)) return v.length > 0 && v.every(p => typeof p === "string" || isRaw(p));
  return isRaw(v) && (Array.isArray(v.runs) || typeof v.text === "string");
}

function paras(v: Json | undefined): Json[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return v.split("\n").map(text => ({ text }));
  return v === undefined ? [] : [v];
}

function slot(edit: Edit, size: number, adding: boolean, key: "at" | "to" = "at"): number {
  const at = edit[key];
  const top = adding ? size : size - 1;
  if (typeof at !== "number" || !Number.isInteger(at) || at < 0 || at > top)
    throw new BadRequest(`${key} 要写 0 到 ${top} 的整数`);
  return at;
}

function moved<T>(list: readonly T[], at: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, out.splice(at, 1)[0]!);
  return out;
}

function blankLike(like: Json | undefined, empty: (r: Raw) => Raw): Json {
  return isRaw(like) ? empty(like) : { text: "" };
}

function paraSteps(edit: Edit, block: Raw, adding: boolean): Step[] {
  const key = textKey(block);
  const list = paras(block[key]);
  const at = slot(edit, list.length, adding);
  if (edit.op === "para-move")
    return [keyStep(edit.lang, block, key, moved(list, at, slot(edit, list.length, false, "to")))];
  const next = [...list];
  if (adding) {
    const value =
      edit.value ??
      blankLike(list[Math.max(at - 1, 0)], ({ text: _t, runs: _r, ...rest }) => ({
        ...rest,
        text: "",
      }));
    if (!isText(value) || Array.isArray(value))
      throw new BadRequest('value 要写一段：一串字，或 {"text": …}、{"runs": […]}');
    next.splice(at, 0, typeof value === "string" ? { text: value } : value);
  } else {
    if (list.length === 1) throw new Conflict("只剩一段了。要删整块，用 delete");
    next.splice(at, 1);
  }
  return [keyStep(edit.lang, block, key, next)];
}

function spansFor(edit: Edit, rows: Json[]): NonNullable<ReturnType<typeof spansIn>> {
  const spans = spansIn(rows);
  if (!spans)
    throw new Conflict(
      `块 ${edit.id} 的表格里，合并的格和被它盖住的格对不上，没${ROW_VERB[edit.op]}。先让 AI 把合并的格改好`,
    );
  return spans;
}

function tableSteps(edit: Edit, lang: string, block: Raw, at: number, adding: boolean): Step[] {
  const rows = block.table as Json[],
    spans = spansFor(edit, rows);
  const heights =
    Array.isArray(block.row_heights) && block.row_heights.length === rows.length
      ? (block.row_heights as number[])
      : null;
  const like = Math.max(at - (adding ? 1 : 0), 0);
  const nextHeights = heights && [...heights];
  let nextRows: Json[],
    grow = 0;
  if (adding) {
    const was = rows[like],
      given = lang === edit.lang ? edit.value : undefined;
    const value =
      given ??
      (Array.isArray(was)
        ? was.map(() => "")
        : isRaw(was)
          ? { ...was, tr: Array.isArray(was.tr) ? was.tr.map(() => "") : [] }
          : { tr: [] });
    if (!Array.isArray(value) && !(isRaw(value) && Array.isArray(value.tr)))
      throw new BadRequest('value 要写一行：["…", "…"] 或 {"tr": ["…", "…"]}');
    nextRows = rowIn(rows, at, value, spans);
    if (spans.length) spansFor(edit, nextRows);
    if (nextHeights) nextHeights.splice(at, 0, (grow = heights![like]!));
  } else {
    nextRows = rowOut(rows, at, spans);
    if (nextHeights) grow = -nextHeights.splice(at, 1)[0]!;
  }
  const steps = [keyStep(lang, block, "table", nextRows)];
  if (!nextHeights) return steps;
  steps.push(keyStep(lang, block, "row_heights", nextHeights));
  const box = block.bbox;
  if (Array.isArray(box) && typeof box[3] === "number")
    steps.push(keyStep(lang, block, "bbox", [...box.slice(0, 3), box[3] + grow]));
  return steps;
}

function rowMove(edit: Edit, lang: string, block: Raw, at: number, to: number): Step[] {
  const rows = block.table as Json[];
  if (tearsSpan(at, to, spansFor(edit, rows)))
    throw new Conflict("这样挪会把上下合并的格拆开，没挪。先让 AI 把那一格拆成不合并的，再挪");
  const heights =
    Array.isArray(block.row_heights) && block.row_heights.length === rows.length
      ? (block.row_heights as Json[])
      : null;
  return [
    keyStep(lang, block, "table", moved(rows, at, to)),
    ...(heights ? [keyStep(lang, block, "row_heights", moved(heights, at, to))] : []),
  ];
}

function rowSteps(doc: Doc, edit: Edit, adding: boolean): Step[] {
  const tables = [edit.lang, ...doc.langs.filter(l => l !== edit.lang)].flatMap(lang => {
    const block = blockIn(doc, lang, edit.id);
    if (block && !Array.isArray(block.table))
      throw new Conflict(`${label(doc.part, lang, edit.id)} 不是表格`);
    return block ? [{ lang, block, size: (block.table as Json[]).length }] : [];
  });
  const size = tables[0]!.size;
  if (tables.some(t => t.size !== size))
    throw new Conflict(
      `块 ${edit.id} 的表格行数两种语言不一样（${tables.map(t => `${t.lang} ${t.size} 行`).join("、")}），没${ROW_VERB[edit.op]}。先把两边改成一样多的行`,
    );
  const at = slot(edit, size, adding);
  if (edit.op === "row-move") {
    const to = slot(edit, size, false, "to");
    return tables.flatMap(t => rowMove(edit, t.lang, t.block, at, to));
  }
  if (!adding && size === 1) throw new Conflict("只剩一行了。要删整个表格，用 delete");
  return tables.flatMap(t => tableSteps(edit, t.lang, t.block, at, adding));
}

function chartSteps(doc: Doc, edit: Edit, block: Raw): Step[] {
  const change = edit as unknown as ChartEdit,
    mine = chartIn(block);
  if (!("chart" in block)) throw new Conflict(`块 ${edit.id} 不是图表`);
  refuse([whyNotChart(mine, change)].filter(why => why !== null));
  const twins = doc.langs
    .filter(l => l !== edit.lang)
    .flatMap(l => {
      const twin = blockIn(doc, l, edit.id),
        other = chartIn(twin),
        how = twin ? twinOf(change, mine!, other) : "apart";
      if (how === "torn")
        throw new Conflict(
          `块 ${edit.id} 的图表在 ${edit.lang} 和 ${l} 里，类别或几组数不一样多，没改。先让 AI 把两边改成一样多`,
        );
      if (how === "apart") return [];
      refuse([whyNotChart(other, change)].flatMap(why => (why === null ? [] : [`${l}：${why}`])));
      return [[l, twin!, other!] as const];
    });
  return [[edit.lang, block, mine!] as const, ...twins].map(([lang, b, chart]) =>
    keyStep(lang, b, "chart", chartAfter(chart, change, lang)),
  );
}

function isCell(v: Json | undefined): boolean {
  return (
    typeof v === "string" || (isRaw(v) && (Array.isArray(v.runs) || typeof v.text === "string"))
  );
}

function cellSteps(edit: Edit, block: Raw): Step[] {
  const rows = block.table;
  if (!Array.isArray(rows)) throw new Conflict(`块 ${edit.id} 不是表格`);
  const [r, c] = edit.cell!;
  const row = rows[r];
  const cells = Array.isArray(row) ? row : isRaw(row) && Array.isArray(row.tr) ? row.tr : null;
  if (!cells || c >= cells.length)
    throw new BadRequest(`块 ${edit.id} 没有第 ${r + 1} 行第 ${c + 1} 格`);
  if (!isCell(edit.value))
    throw new BadRequest('value 要写一格：一串字，或 {"text": …}、{"runs": […]}');
  const next = cells.map((x, k) => (k === c ? edit.value! : x));
  return [
    keyStep(
      edit.lang,
      block,
      "table",
      rows.map((x, k) => (k !== r ? x : Array.isArray(x) ? next : { ...(x as Raw), tr: next })),
    ),
  ];
}

function storeData(
  root: string,
  data: string,
  name: string | undefined,
  old: Json | undefined,
): string {
  const comma = data.indexOf(",");
  const bytes = comma >= 0 ? strictBase64(data.slice(comma + 1)) : null;
  const head = data.slice(0, Math.max(comma, 0));
  if (!head.startsWith("data:image/") || !bytes?.length)
    throw new BadRequest("data 要写图片的 data: 网址，如 data:image/png;base64,…");
  return storedImage(
    root,
    typeof old === "string" ? old : "",
    name ?? "image.png",
    head.slice(5).split(";")[0]!,
    bytes,
  );
}

function insideSrc(root: string, src: string | undefined): string {
  if (typeof src !== "string" || !src || isAbsolute(src) || src.split(/[/\\]/).includes(".."))
    throw new BadRequest("换图要写 src（稿子目录里的路径，如 assets/x.png）或 data");
  if (!existsSync(join(root, src)) || strays(root, src))
    throw new Conflict(`${src} 不在稿子目录里`);
  return src;
}

function imageSrc(root: string, edit: Edit, old: Json | undefined): string {
  return typeof edit.data === "string"
    ? storeData(root, edit.data, edit.name, old)
    : insideSrc(root, edit.src);
}

function refuse(faults: readonly string[]): void {
  if (faults.length) throw new Conflict(faults.join("；"));
}

function posterSteps(root: string, doc: Doc, edit: Edit, block: Raw): Step[] {
  const poster = edit.value === null ? undefined : imageSrc(root, edit, block.poster ?? block.html);
  refuse([posterFault(onDisk(root), poster)].filter(why => why !== null));
  const twins = doc.langs
    .filter(l => l !== edit.lang)
    .flatMap(l => {
      const twin = blockIn(doc, l, edit.id);
      return twin && same(twin.html, block.html) && same(twin.poster, block.poster)
        ? [[l, twin] as const]
        : [];
    });
  return [[edit.lang, block] as const, ...twins].flatMap(([lang, b]) =>
    same(b.poster, poster) ? [] : [turnStep(lang, b, "poster", poster)],
  );
}

function listsFor(doc: Doc, here: string): { lang: string; list: Raw[] }[] {
  const lists = [here, ...doc.langs.filter(lang => lang !== here)].map(lang => ({
    lang,
    list: blocksOf(doc.raw, doc.part, lang),
  }));
  const missing = lists.find(
    ({ lang, list }) =>
      !list && (lang === here || doc.part.kind !== "page" || isRaw(doc.raw[lang])),
  );
  if (missing)
    throw new Conflict(
      `${placeOf(doc.part)} 里没有 ${missing.lang} 的块列表，加不了。先让 AI 补上`,
    );
  return lists.flatMap(({ lang, list }) => (list ? [{ lang, list }] : []));
}

function addSteps(root: string, deck: Raw, doc: Doc, edit: Edit): Step[] {
  const lists = listsFor(doc, edit.lang);
  const v = edit.value as New;
  if (v.src !== undefined) insideSrc(root, v.src);
  const block = newBlock(root, edit.id, v, deck, lists[0]!.list);
  if (block.html !== undefined) refuse(blockFaults(onDisk(root), block));
  return lists.map(({ lang, list }) => ({
    lang,
    at: list.length,
    ...neighbours([...list, block], list.length),
    new: structuredClone(block),
  }));
}

function pasteSteps(root: string, deck: Raw, doc: Doc, edit: Edit): Step[] {
  const lists = listsFor(doc, edit.lang),
    page = doc.part.kind === "page" ? doc.raw : null;
  const pieces = piecesFor(
    edit.value as Pasted,
    edit.ids!,
    lists.map(x => x.lang),
    edit.lang,
    page !== null,
  );
  const why = whyNotPaste(
    { root, deck, page, langs: doc.langs, versions: versionsOf(root, doc.langs) },
    pieces,
  );
  if (why) throw new Conflict(why);
  return lists.flatMap(({ lang, list }) => {
    const all = [...list, ...pieces[lang]!];
    return pieces[lang]!.map((block, k) => ({
      lang,
      at: list.length + k,
      ...neighbours(all, list.length + k),
      new: block,
    }));
  });
}

function copiedFrom({ op, value, ids }: Edit): Change["copied"] {
  const { of, ...given } = (op === "paste" ? value : {}) as Pasted,
    blocks = Object.entries(given.blocks ?? {});
  if (!of?.some(Boolean)) return undefined;
  const origins = of.map((from, k) => {
    if (!from) return null;
    const { n, was, file, ...rest } = from;
    return {
      ...rest,
      file: n === undefined ? file : variantFile(pageName(file), n),
      ...(was && blocks.some(([lang, list]) => !same(was[lang] ?? null, list[k]!)) ? { was } : {}),
    };
  });
  return { value: { ...given, of: origins }, ids: ids! };
}

function typedOver(own: Raw, was: Raw, shown: Raw): Raw {
  const out = { ...own };
  for (const key of new Set([...Object.keys(was), ...Object.keys(shown)])) {
    if (same(was[key], shown[key])) continue;
    const got = mergeKey(key, own[key], was[key], shown[key]),
      value = got === CLASH ? shown[key] : got;
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
  return out;
}

const typedOn = (own: Raw, was: Raw | null, shown: Raw | null) =>
  was && shown
    ? Object.keys(was).flatMap(key =>
        same(own[key], was[key]) || same(shown[key], was[key])
          ? []
          : [{ key, ...(own[key] === undefined ? {} : { old: own[key] }), new: was[key]! }],
      )
    : [];

const shifted = (frame: Frame, from: Frame, to: Frame) =>
  frame.map((v, k) => Math.round((v + to[k]! - from[k]!) * 100) / 100) as Frame;

type Piece = { block: Raw | null; frame: Frame | null };

function ownPiece(
  own: Raw | undefined,
  { block: shown, frame }: Piece,
  was: Raw | null,
  beside: Piece | undefined,
): Piece {
  if (!own) return { block: null, frame: null };
  const block = shown && was ? typedOver(own, was, shown) : own,
    here = frameOf(block),
    from = shown ? { block: shown, frame } : beside,
    there = from?.block && frameOf(from.block);
  return { block, frame: here && there && from.frame ? shifted(from.frame, there, here) : frame };
}

const atEnd = (lang: string, block: Json | undefined): Step => ({ lang, next: null, new: block! });

export function recopied(
  c: Change,
  then: (at: number) => Book | undefined,
): { own: Step[]; shown: Step[]; typed: Touch[] } {
  if (!c.copied) return { own: c.steps, shown: c.steps, typed: [] };
  const {
      value: { blocks, frames = {}, of },
      ids,
    } = c.copied,
    langs = Object.keys(blocks),
    typed: Touch[] = [];
  const given = new Map([...slotsOf({ blocks }).keys()].map((slot, k) => [slot, ids[k]!]));
  const ownIn = (from: Origin): Map<string, Raw> => {
    const doc = then(Math.min(from.at, bornAt(c)))?.get(
      from.file === DECK_FILE ? "" : keyInHistory(from.file),
    );
    return new Map(
      langs.flatMap(lang => {
        const block = doc && blockIn({ ...doc, part: partOf(from) }, lang, from.id);
        return block ? [[lang, block] as const] : [];
      }),
    );
  };
  const pieces = of!.map((from, k) => {
    const own = from ? ownIn(from) : new Map<string, Raw>(),
      shown = new Map(
        langs.map(lang => [lang, { block: blocks[lang]![k]!, frame: frames[lang]?.[k] ?? null }]),
      );
    const beside = [...shown.values()].find(({ block }) => block);
    for (const [lang, block] of from?.was ? own : [])
      typed.push(
        ...typedOn(block, from!.was![lang] as Raw | null, blocks[lang]![k]!).map(step => ({
          ...(c.file === DECK_FILE ? {} : { page: keyInHistory(c.file) }),
          ...(c.layout === undefined ? {} : { layout: c.layout }),
          block: given.get(JSON.stringify([k]))!,
          step: { lang, ...step },
        })),
      );
    return own.size
      ? new Map(
          langs.map(lang => [
            lang,
            ownPiece(
              own.get(lang),
              shown.get(lang)!,
              from!.was ? (from!.was[lang] as Raw | null) : shown.get(lang)!.block,
              beside,
            ),
          ]),
        )
      : shown;
  });
  const side = <K extends keyof Piece>(key: K) =>
    Object.fromEntries(langs.map(lang => [lang, pieces.map(piece => piece.get(lang)![key])]));
  const value = { blocks: side("block"), frames: side("frame") };
  const shown = c.steps.map(s => atEnd(s.lang, s.new));
  if (same(value.blocks, blocks)) return { own: shown, shown, typed };
  const names = [...slotsOf(value)].map(
    ([slot, id], k) => given.get(slot) ?? `${ids[0]}_${id ?? k}`,
  );
  const brought = langs.filter(
    lang => !blocks[lang]!.some(Boolean) && value.blocks[lang]!.some(Boolean),
  );
  const made = piecesFor(
    value,
    names,
    [...new Set([...c.steps.map(s => s.lang), ...brought])],
    c.lang,
    c.file !== DECK_FILE,
  );
  return {
    own: Object.entries(made).flatMap(([lang, list]) => list.map(block => atEnd(lang, block))),
    shown,
    typed,
  };
}

function stepsOf(root: string, doc: Doc, edit: Edit, block: Raw, deck: Raw): Step[] {
  switch (edit.op) {
    case "text":
      if (edit.cell) return cellSteps(edit, block);
      if (!isText(edit.value))
        throw new BadRequest('value 要写字：一串字、{"runs": […]}，或段的列表 […]');
      return [keyStep(edit.lang, block, textKey(block), edit.value!)];
    case "bbox": {
      const v = edit.value;
      if (!isFrame(v)) throw new BadRequest("value 要写 [左, 上, 宽, 高]，单位 pt，宽高不能是负数");
      return frameSteps(doc, edit, block, v);
    }
    case "line": {
      const v = edit.value;
      if (
        !Array.isArray(v) ||
        v.length !== 4 ||
        !v.every(n => typeof n === "number" && Number.isFinite(n))
      )
        throw new BadRequest("value 要写线的两头 [x1, y1, x2, y2]，单位 pt");
      if (typeof block.line !== "string") throw new Conflict(`块 ${edit.id} 不是线`);
      const twins = doc.langs
        .filter(l => l !== edit.lang)
        .flatMap(l => {
          const twin = blockIn(doc, l, edit.id);
          return twin && same(twin.line, block.line) && same(frameOf(twin), frameOf(block))
            ? [[l, twin] as const]
            : [];
        });
      return [[edit.lang, block] as const, ...twins].flatMap(([lang, b]) =>
        Object.entries(lineTo(b, v as number[])).map(([key, value]) =>
          keyStep(lang, b, key, value),
        ),
      );
    }
    case "fill":
      if (edit.value !== null && (typeof edit.value !== "string" || !edit.value))
        throw new BadRequest('value 要写颜色，如 "#accent1"；不填色写 null');
      if (edit.value === null && (block.fill ?? "none") === "none") return [];
      return synced(doc, edit, block, "fill", edit.value ?? "none");
    case "set":
      return styleSteps(doc, edit, block, deck);
    case "image":
      if ("html" in block) return posterSteps(root, doc, edit, block);
      if (!("image" in block)) throw new Conflict(`块 ${edit.id} 不是图片`);
      return pictureSteps(doc, edit, block, imageSrc(root, edit, block.image));
    case "delete":
      return [edit.lang, ...doc.langs.filter(l => l !== edit.lang)].flatMap(lang => {
        const spot = find(blocksOf(doc.raw, doc.part, lang), edit.id);
        if (!spot) return [];
        return [
          {
            lang,
            at: spot.k,
            ...neighbours(spot.list, spot.k),
            ...(spot.in === undefined ? {} : { in: spot.in }),
            old: spot.list[spot.k]!,
          },
        ];
      });
    case "para-add":
    case "para-del":
    case "para-move":
      return paraSteps(edit, block, edit.op === "para-add");
    case "row-add":
    case "row-del":
    case "row-move":
      return rowSteps(doc, edit, edit.op === "row-add");
    case "chart":
      return chartSteps(doc, edit, block);
    case "add":
    case "paste":
    case "layout":
    case "transition":
    case "rename":
    case "layout-add":
    case "layout-copy":
    case "layout-del":
    case "page-add":
    case "page-copy":
    case "page-del":
    case "page-order":
    case "page-hide":
    case "page-show":
    case "page-section":
    case "for":
    case "page-for":
    case "notes":
    case "look":
    case "variant-add":
    case "variant-use":
    case "variant-del":
    case "variant-note":
    case "variant-order":
    case "web-text":
    case "web-source":
      throw new BadRequest("加块、版式、风格、方案、网页和整页不按现有的块改");
  }
}

function layoutThere(deck: Raw, name: Json | undefined): void {
  const names = layoutsIn(deck);
  if (typeof name === "string" && !names.includes(name))
    throw new Conflict(
      `${DECK_FILE} 里没有叫「${name}」的版式。有的是：${names.join("、") || "（空）"}`,
    );
}

function layoutSteps(deck: Raw, doc: Doc, edit: Edit): Step[] {
  if (doc.part.kind !== "page") throw new BadRequest(`换版式要写在页面文件上，不是 ${DECK_FILE}`);
  const v = edit.value;
  if (v !== null && (typeof v !== "string" || !v))
    throw new BadRequest("value 要写版式的名字；不用版式写 null");
  if (v !== null) layoutThere(deck, v);
  const old = doc.raw.layout ?? null;
  if (same(old, v)) return [];
  return [turnStep("", doc.raw, "layout", v ?? undefined)];
}

function transitionSteps(doc: Doc, edit: Edit): Step[] {
  if (doc.part.kind !== "page") throw new BadRequest(`改切换要写在页面文件上，不是 ${DECK_FILE}`);
  const v = edit.value;
  if (v !== null && !isTransition(v))
    throw new BadRequest(
      `value 要写切换的名字：${Object.keys(TRANSITION_NAMES).join("、")}；跟整份稿写 null`,
    );
  if (same(doc.raw.transition ?? null, v)) return [];
  return [turnStep("", doc.raw, "transition", v ?? undefined)];
}

const lookNamed = (name: Json | undefined) => LOOKS.find(look => look.name === name);

function lookSteps(doc: Doc, edit: Edit): Step[] {
  const { theme, styles } = dressedIn(doc.raw, lookNamed(edit.value)!),
    was = isRaw(doc.raw.theme) ? doc.raw.theme : {};
  const worn = {
    theme: { ...was, colors: { ...(isRaw(was.colors) ? was.colors : {}), ...theme.colors } },
    styles: { ...(isRaw(doc.raw.styles) ? doc.raw.styles : {}), ...styles },
  };
  return Object.entries(worn).flatMap(([key, value]) =>
    same(doc.raw[key] ?? {}, value) ? [] : [keyStep("", doc.raw, key, value)],
  );
}

function hideSteps(doc: Doc, e: Edit): Step[] {
  const on = e.op === "page-hide";
  if (doc.part.kind !== "page") throw new BadRequest(`隐藏要写在页面文件上，不是 ${DECK_FILE}`);
  if ((doc.raw.hidden === true) === on) return [];
  return [turnStep("", doc.raw, "hidden", on ? true : undefined)];
}

function sectionSteps(doc: Doc, e: Edit): Step[] {
  if (doc.part.kind !== "page") throw new BadRequest(`改节要写在页面文件上，不是 ${DECK_FILE}`);
  if (e.value !== null && typeof e.value !== "string")
    throw new BadRequest("value 要写节的名字；删掉这一节写 null，页都留着");
  const name = sectionName(e.value);
  if (e.value !== null && name === null) throw new Conflict("节的名字是空的，写一个名字");
  return same(doc.raw.section ?? null, name)
    ? []
    : [turnStep("", doc.raw, "section", name ?? undefined)];
}

function versionsOf(root: string, langs: string[]): Version[] {
  return versionList(configOf(root, langs).versions);
}

function forStep(lang: string, node: Raw, who: Json): Step[] {
  return same(readersOf(node.for) as Json, who)
    ? []
    : [turnStep(lang, node, "for", who ?? undefined)];
}

function markSteps(root: string, doc: Doc, e: Edit): Step[] {
  const versions = versionsOf(root, doc.langs),
    who = e.value as string[] | null;
  if (doc.part.kind !== "page") throw new Conflict("母版里的东西不分版本，每一版都一样");
  if (who?.some(a => !audiences(versions).includes(a)))
    throw new Conflict("不认识这一类人，按 deck.json 里的版本写");
  const why = whyNotFor({
    page: doc.raw,
    langs: doc.langs,
    id: e.op === "for" ? e.id : null,
    who,
    versions,
    place: `${pageOf(doc.file)} 这一页`,
    langName,
  });
  if (why) throw new Conflict(why);
  if (e.op === "page-for") return forStep("", doc.raw, who);
  return [e.lang, ...doc.langs.filter(l => l !== e.lang)].flatMap(lang => {
    const block = blockIn(doc, lang, e.id);
    return block ? forStep(lang, block, who) : [];
  });
}

const notesIn = (raw: Raw, lang: string): Raw[] =>
  isRaw(raw[lang]) && Array.isArray(raw[lang].notes) ? (raw[lang].notes as Raw[]) : [];

function noteSteps(root: string, doc: Doc, e: Edit): Step[] {
  const side = doc.raw[e.lang],
    next = e.value as Raw[];
  if (!isRaw(side)) throw new Conflict(`${doc.file} 没有${langName(e.lang)}，先让 AI 补上`);
  const now = notesIn(doc.raw, e.lang),
    was = new Set(now.flatMap(n => readersOf(n.for) ?? [])),
    versions = versionsOf(root, doc.langs),
    known = noteAudiences(versions);
  const lost = next
    .flatMap(n => readersOf(n.for) ?? [])
    .find(a => !was.has(a) && !known.includes(a));
  if (lost !== undefined)
    throw new Conflict(
      `没有哪个版本带着只给${readerNames(versions, [lost])}看的讲稿，标了哪个版本都看不到`,
    );
  if (same(now, next)) return [];
  return [turnStep(e.lang, side, "notes", next.length ? next : undefined)];
}

function allThere(doc: Doc): void {
  const missing = doc.raw.hidden === true ? undefined : doc.langs.find(l => !isRaw(doc.raw[l]));
  if (missing !== undefined)
    throw new Conflict(
      `这一页没有${langName(missing)}，取消隐藏以后整份稿子拼不出来，先让 AI 补上`,
    );
}

const pageRaw = (root: string, file: string) => parseRaw(textAt(join(root, file)), file);

function rawIn(root: string, file: string): Raw | null {
  try {
    return pageRaw(root, file);
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return null;
  }
}

function turned(
  list: readonly string[],
  e: Edit,
  deck: Raw,
  used: () => readonly string[],
): Placed[] {
  const at = (file: string) => {
    if (!list.includes(file)) throw new Conflict(`${file} 不在了，等页面换上新内容再改`);
    return list.indexOf(file);
  };
  const files = list.map((file): Placed => ({ file }));
  if (e.op === "page-del") return files.toSpliced(at(e.file), 1);
  if (e.op === "page-order") {
    const want = e.value as string[],
      held = [...list].sort();
    if (!same([...want].sort(), held) || !e.moved!.every(f => list.includes(f)))
      throw new BadRequest("value 要写全部页面文件的新顺序，moved 写挪了哪几页");
    return want.map(file => ({ file }));
  }
  const name = pageName(e.file);
  if (list.some(f => pageName(f) === name) || used().includes(name))
    throw new Conflict(`新页的名字 ${name} 已经用过了，换一个名字`);
  if (e.op === "page-add") layoutThere(deck, e.value);
  else at(e.of!);
  return files.toSpliced(at(e.after ?? e.of!) + 1, 0, {
    file: e.file,
    text: "",
    like: e.of ?? null,
  });
}

function refile(history: History, moves: Record<string, string>): void {
  for (const c of [...history.applied, ...history.undone]) c.file = moves[c.file] ?? c.file;
}

function putPages(
  root: string,
  shown: Shown,
  history: History,
  list: readonly Placed[],
  files?: readonly string[],
): Written {
  const wrote = writePages(root, list, files);
  refile(history, wrote.moves);
  return wrote;
}

export function whyNotDelete(root: string): string {
  const why = whyNoArchive(root);
  return why && `没删：${why}。删掉的页要靠存档找回，现在先用隐藏`;
}

const turnsOf = (
  list: readonly string[],
  e: Edit,
  after: readonly Placed[],
  rawOf: (file: string) => Raw,
) =>
  remarked(
    list.map(file => ({ file, section: sectionName(rawOf(file).section) })),
    after.map(p => p.file),
    { moved: e.moved, under: e.under },
  );

function mark(doc: Doc, section: string | null): Touch {
  const step = turnStep("", doc.raw, "section", section ?? undefined);
  apply(doc, PAGE, [step], true, () => doc.file);
  return { page: pageOf(doc.file), block: PAGE, step };
}

export const unmarked = ({ section: _, ...raw }: Raw): Raw => raw;

function listEdit(
  root: string,
  e: Edit,
  was: ReadonlySet<string>,
  history: History,
  shown: Shown,
): Done {
  const before = pagesSeen(root, e.pages!),
    langs = langsOf(root),
    deck = deckRaw(root),
    unkept =
      e.op === "page-del" &&
      !history.applied.some(
        c =>
          c.id === e.added &&
          (c.op === "page-add" || c.op === "page-copy") &&
          pageName(c.file) === pageName(e.file),
      )
        ? whyNotDelete(root)
        : "";
  if (unkept) throw new Conflict(unkept);
  const list = turned(before, e, deck, () =>
    namesUsed(root, [...history.applied, ...history.undone]),
  );
  const source =
    e.op === "page-del" || e.op === "page-copy"
      ? load(root, { file: e.of ?? e.file }, shown)
      : null;
  if (source && source.rev !== e.rev)
    throw new Conflict(
      `${source.file} 在外面改过了，没${e.op === "page-del" ? "删" : "复制"}。等页面换上新内容再改`,
      source.rev,
    );
  const kit = e.op === "page-add" ? e.kit : undefined,
    photo = photoFor(root, kit),
    sample = SAMPLES.find(s => s.name === kit)?.title.zh;
  const body =
    source && e.op === "page-copy" && "section" in source.raw
      ? patchForge(source.text, unmarked(source.raw))
      : (source?.text ??
        (e.op === "page-add"
          ? formatForge(newPage(deck, e.value as string | null, kit, photo?.src))
          : undefined));
  const made = list.find(p => p.text !== undefined);
  if (made) made.text = body;
  const raws = new Map(before.map(f => [f, pageRaw(root, f)]));
  leftOver(
    root,
    langs,
    list.map(p => (p === made ? parseRaw(body!, p.file) : raws.get(p.file)!)),
  );
  const turns = turnsOf(before, e, list, f => raws.get(f)!);
  if (
    e.op === "page-order" &&
    !turns.size &&
    same(
      list.map(p => p.file),
      before,
    )
  )
    return done(e.file, "", null, history);
  const marks: Touch[] = [],
    cuts: Cuts = [],
    seen: [string, string][] = [],
    beside: string[] = [];
  for (const [at, section] of turns) {
    const doc = load(root, { file: at }, shown);
    marks.push(mark(doc, section));
    for (const d of [doc, ...aligned(root, [doc], shown)]) {
      const text = patchForge(d.text, d.raw),
        rev = store(root, d, shown, text);
      cuts.push(cutIn(d.key, d.text, text));
      if (e.revs?.[d.file] === d.rev) seen.push([d.file, rev]);
      if (d !== doc) beside.push(d.file);
    }
  }
  const variants = source && bodiesOf(root, pageName(source.file));
  if (variants && e.op === "page-copy")
    for (const [n, text] of Object.entries(variants.bodies))
      variants.bodies[n] = patchForge(
        text,
        unmarked(parseRaw(text, variantFile(pageName(source.file), Number(n)))),
      );
  const wrote = putPages(root, shown, history, list),
    now = (at: string) => wrote.moves[at] ?? at,
    file = now(e.file);
  if (variants)
    beside.push(
      ...(e.op === "page-del"
        ? dropBodies
        : (r: string, page: string) => putBodies(r, page, variants))(root, pageName(file)),
    );
  const last = history.applied.at(-1),
    names = e.moved?.map(pageName);
  const into =
    last &&
    !marks.length &&
    !last.pages?.marks &&
    last.id === e.join &&
    last.op === "page-order" &&
    e.op === last.op &&
    last.by === e.by &&
    same(last.pages!.moved, names)
      ? last
      : null;
  const section =
    e.op === "page-order"
      ? movedWhole(
          before.map(f => ({ file: f, section: sectionName(raws.get(f)!.section) })),
          e.moved!,
        )
      : null;
  const pages: Pages = {
    before: into?.pages!.before ?? before,
    after: wrote.pages,
    ...(body === undefined ? {} : { body }),
    ...(e.of === undefined ? {} : { of: pageName(e.of) }),
    ...(sample === undefined ? {} : { sample }),
    ...(photo?.made ? { photo: photo.src } : {}),
    ...(names ? { moved: names } : {}),
    ...(section === null ? {} : { section }),
    ...(marks.length ? { marks } : {}),
    ...(variants ? { variants } : {}),
  };
  const change: Change = {
    id: into?.id ?? changeId(),
    ts: stamp(),
    by: e.by,
    op: e.op,
    file,
    lang: "",
    block: PAGE,
    steps: [],
    ...(cuts.length ? { cuts } : {}),
    pages,
  };
  remember(root, was, history, change, into, !into || !same(pages.before, pages.after));
  return {
    ...done(file, made ? shown.keep(file, body!) : "", change, history),
    files: [...(made ? [file] : []), ...[...turns.keys()].map(now), ...beside],
    revs: Object.fromEntries(seen.map(([at, rev]) => [now(at), rev])),
    ...(photo === undefined ? {} : { made: [photo.src] }),
    ...wrote,
  };
}

function newName(v: Json | undefined): string {
  if (typeof v !== "string") throw new BadRequest("value 要写版式的新名字");
  if (!v.trim()) throw new Conflict("版式的新名字是空的，写一个名字");
  return v.trim();
}

function fromFor(deck: Doc, was: string): Json | undefined {
  const layer = isRaw(deck.raw.layouts) ? deck.raw.layouts[was] : undefined;
  return isRaw(layer) && layer.from === undefined && deck.raw.imported !== undefined
    ? was
    : undefined;
}

function pagesOf(root: string, shown: Shown): Doc[] {
  return [
    ...pagesNow(root).map(file => load(root, { file }, shown)),
    ...variantFiles(root).flatMap(file => readable(root, file, shown)),
  ];
}

export function layoutMap(deck: Doc): Raw {
  return isRaw(deck.raw.layouts) ? deck.raw.layouts : {};
}

function layoutHere(deck: Doc, name: string, verb: string | null): Raw {
  const names = layoutsIn(deck.raw);
  if (!names.includes(name))
    throw new Conflict(
      `${DECK_FILE} 里没有叫「${name}」的版式了，${verb ? `${verb}不了` : "等页面换上新内容再改"}。有的是：${names.join("、") || "（空）"}`,
    );
  return layoutMap(deck)[name] as Raw;
}

function nameFree(deck: Doc, name: string, verb: string | null): void {
  if (layoutsIn(deck.raw).includes(name))
    throw new Conflict(
      `已经有叫「${name}」的版式了，${verb ? `${verb}不了。先把那个版式改个名` : "换一个名字"}`,
    );
}

function unused(docs: readonly Doc[], name: string, verb: string): void {
  const pages = docs.filter(d => !variantIn(d.file));
  const used = pages.flatMap((p, k) => (p.raw.layout === name ? [k + 1] : []));
  if (used.length)
    throw new Conflict(
      `第 ${used.join("、")} 页在用「${name}」，${verb}不了。先给${used.length > 1 ? "它们" : "它"}换版式`,
    );
  const aside = docs
    .filter(d => variantIn(d.file) && d.raw.layout === name)
    .map(d => partName(d.part));
  if (aside.length)
    throw new Conflict(
      `${aside.join("、")}在用「${name}」，${verb}不了。先给${aside.length > 1 ? "它们" : "它"}换版式，或者删掉`,
    );
}

function idsIn(layer: Json | undefined): string[] {
  return isRaw(layer)
    ? Object.values(layer).flatMap(list =>
        Array.isArray(list)
          ? walk(list as Raw[]).flatMap(b => (typeof b.id === "string" ? [b.id] : []))
          : [],
      )
    : [];
}

function idsFree(deck: Doc, name: string, body: Raw, verb: string): void {
  const mine = idsIn(body);
  for (const [where, layer] of [
    ["母版", deck.raw.master],
    ...Object.entries(layoutMap(deck)).map(([other, l]) => [`版式「${other}」`, l] as const),
  ] as const) {
    const taken = new Set(idsIn(layer)),
      twin = mine.find(id => taken.has(id));
    if (twin !== undefined)
      throw new Conflict(
        `版式「${name}」里的块 ${twin} 和${where}里的重名了，${verb}不了。先把那一块的 id 改掉`,
      );
  }
}

export function copiedSheet(book: Book, { of, body }: Sheet, alone: Book): Raw {
  const source = of === undefined ? undefined : layoutMap(alone.get("")!)[of];
  if (!isRaw(source)) return body;
  const ids = idsIn(body),
    taken = new Set([
      ...ids,
      ...[...book.values()]
        .flatMap(doc =>
          doc.key
            ? doc.langs.map(l => ({ [l]: blocksOf(doc.raw, doc.part, l) }))
            : [doc.raw.master, ...Object.values(layoutMap(doc))],
        )
        .flatMap(idsIn),
    ]);
  const { from: _, ...copy } = renewed(
    source,
    taken,
    new Map(ids.map(id => [id.replace(/_\d+$/, ""), id])),
  );
  return body.from === undefined ? copy : { from: body.from, ...copy };
}

function renewed(body: Raw, taken: Set<string>, made = new Map<string, string>()): Raw {
  const rename = (id: string): string => {
    if (made.has(id)) return made.get(id)!;
    let n = 2;
    while (taken.has(`${id}_${n}`)) n++;
    taken.add(`${id}_${n}`);
    made.set(id, `${id}_${n}`);
    return made.get(id)!;
  };
  const block = (b: Json): Json =>
    isRaw(b)
      ? {
          ...b,
          ...(typeof b.id === "string" ? { id: rename(b.id) } : {}),
          ...(Array.isArray(b.group) ? { group: b.group.map(block) } : {}),
        }
      : b;
  return Object.fromEntries(
    Object.entries(structuredClone(body)).map(([k, v]) => [k, Array.isArray(v) ? v.map(block) : v]),
  );
}

function putSheet(deck: Doc, name: string, sheet: Omit<Sheet, "cut">): void {
  const entries = Object.entries(layoutMap(deck)),
    at = (other: string | null) => entries.findIndex(([n]) => n === other);
  const slot =
    at(sheet.next) >= 0
      ? at(sheet.next)
      : at(sheet.prev) >= 0
        ? at(sheet.prev) + 1
        : sheet.prev === null
          ? 0
          : entries.length;
  entries.splice(slot, 0, [name, structuredClone(sheet.body)]);
  deck.raw.layouts = Object.fromEntries(entries);
}

function pullSheet(deck: Doc, name: string, first: boolean): void {
  const { [name]: _, ...rest } = layoutMap(deck);
  if (first && !Object.keys(rest).length) delete deck.raw.layouts;
  else deck.raw.layouts = rest;
}

function shiftSheet(deck: Doc, name: string, sheet: Omit<Sheet, "cut">, present: boolean): void {
  if (present) putSheet(deck, name, sheet);
  else pullSheet(deck, name, sheet.first === true);
}

function sheetFor(
  deck: Doc,
  pages: readonly Doc[],
  e: Edit,
): { name: string; sheet: Omit<Sheet, "cut"> } {
  const names = layoutsIn(deck.raw),
    near = (k: number) => names[k] ?? null;
  if (e.op === "layout-del") {
    const body = layoutHere(deck, e.layout!, null),
      at = names.indexOf(e.layout!);
    unused(pages, e.layout!, "删");
    return { name: e.layout!, sheet: { body, prev: near(at - 1), next: near(at + 1) } };
  }
  const name = newName(e.value);
  const source = e.op === "layout-copy" ? layoutHere(deck, e.layout!, null) : null;
  nameFree(deck, name, null);
  const at =
    e.layout !== undefined && names.includes(e.layout) ? names.indexOf(e.layout) : names.length - 1;
  const place = {
    prev: near(at),
    next: near(at + 1),
    ...(deck.raw.layouts === undefined ? { first: true as const } : {}),
  };
  if (!source)
    return {
      name,
      sheet: {
        body: {
          ...(deck.raw.imported === undefined ? {} : { from: null }),
          ...Object.fromEntries(deck.langs.map(l => [l, []])),
        },
        ...place,
      },
    };
  const taken = new Set(
    [
      deck.raw.master,
      ...Object.values(layoutMap(deck)),
      ...pages.flatMap(p => p.langs.map(l => ({ [l]: blocksOf(p.raw, p.part, l) }))),
    ].flatMap(idsIn),
  );
  const from = fromFor(deck, e.layout!),
    body = renewed(source, taken);
  return {
    name,
    sheet: { body: from === undefined ? body : { from, ...body }, ...place, of: e.layout! },
  };
}

function sheetEdit(
  root: string,
  e: Edit,
  was: ReadonlySet<string>,
  doc: Doc,
  seen: Doc,
  history: History,
  shown: Shown,
): Done {
  if (
    e.op === "layout-del" &&
    seen !== doc &&
    !same(layoutMap(seen)[e.layout!], layoutHere(doc, e.layout!, null))
  )
    throw new Conflict(`版式「${e.layout}」在外面改过了，没删。等页面换上新内容再改`, doc.rev);
  const { name, sheet } = sheetFor(doc, pagesOf(root, shown), e),
    present = e.op !== "layout-del";
  shiftSheet(doc, name, sheet, present);
  if (seen !== doc) shiftSheet(seen, name, sheet, present);
  const text = patchForge(doc.text, doc.raw),
    rev = store(root, doc, shown, text);
  const change: Change = {
    id: changeId(),
    ts: stamp(),
    by: e.by,
    op: e.op,
    file: DECK_FILE,
    layout: name,
    lang: "",
    block: PAGE,
    steps: [],
    sheet: { ...sheet, cut: cutOf(doc.text, text) },
  };
  remember(root, was, history, change, null);
  return {
    ...done(
      e.file,
      seen === doc ? rev : shown.keep(DECK_FILE, patchForge(seen.text, seen.raw)),
      change,
      history,
    ),
    files: [DECK_FILE],
  };
}

export function rewindSheet(
  deck: Doc,
  pages: readonly Doc[],
  c: Change,
  forward: boolean,
  verb: string,
): void {
  const name = c.layout!,
    sheet = c.sheet!,
    present = (c.op !== "layout-del") === forward;
  if (present) {
    nameFree(deck, name, verb);
    idsFree(deck, name, sheet.body, verb);
  } else {
    const now = layoutHere(deck, name, verb);
    unused(pages, name, verb);
    if (!same(now, sheet.body))
      throw new Conflict(
        `版式「${name}」在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`,
      );
  }
  shiftSheet(deck, name, sheet, present);
}

export function renameIn(
  docs: readonly Doc[],
  was: string,
  now: string,
  from: Json | undefined,
  forward: boolean,
  verb: string | null,
): Doc[] {
  const [deck, ...pages] = docs as [Doc, ...Doc[]];
  const layouts = layoutMap(deck);
  const names = Object.keys(layouts);
  layoutHere(deck, was, verb);
  nameFree(deck, now, verb);
  const layer = layouts[was]!;
  if (isRaw(layer) && from !== undefined && forward && layer.from === undefined)
    putAfter(layer, null, "from", from);
  if (isRaw(layer) && from !== undefined && !forward && same(layer.from, from)) delete layer.from;
  deck.raw.layouts = Object.fromEntries(
    names.map(name => (name === was ? [now, layer] : [name, layouts[name]!])),
  );
  const moved = pages.filter(p => p.raw.layout === was);
  for (const p of moved) p.raw.layout = now;
  return [deck, ...moved];
}

const isBorn = (c: Change) => c.op === "layout-add" || c.op === "layout-copy";

function relabelled(c: Change, to: (name: string) => string, near = to): Change {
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

const turnsLayout = (c: Change) => c.op === "rename" || c.op === "layout-del";

function fate(
  name: string,
  turns: readonly Change[],
): { name: string; turned: boolean; dead: boolean } {
  let turned = false;
  for (const c of turns) {
    if (c.op === "layout-del" && c.layout === name) return { name, turned: true, dead: true };
    if (c.op !== "rename" || c.rename!.was !== name) continue;
    [name, turned] = [c.layout!, true];
  }
  return { name, turned, dead: false };
}

type Today = { change: Change; lost: string[] };

function today(c: Change, turns: readonly Change[]): Today {
  if (!turns.length) return { change: c, lost: [] };
  if (c.op === "rename")
    return { change: c, lost: fate(c.layout!, turns).turned ? [c.layout!] : [] };
  const lost: string[] = [],
    change = relabelled(
      c,
      name => {
        const now = fate(name, turns);
        if (now.dead) lost.push(now.name);
        return now.name;
      },
      name => fate(name, turns).name,
    );
  return { change, lost };
}

function allToday(changes: readonly Change[]): Today[] {
  const turns: Change[] = [];
  return changes
    .toReversed()
    .map(c => {
      const now = today(c, turns);
      if (turnsLayout(c)) turns.unshift(c);
      return now;
    })
    .reverse();
}

function stolen(deck: Raw, lost: readonly string[]): string | undefined {
  return lost.find(name => layoutsIn(deck).includes(name));
}

export function takeOut(changes: readonly Change[], at: number): Today & { rest: Change[] } {
  const c = changes[at]!,
    later = changes.slice(at + 1);
  const rest =
    c.op === "rename"
      ? later.map(x => relabelled(x, name => (name === c.layout ? c.rename!.was : name)))
      : later;
  return { ...today(c, later.filter(turnsLayout)), rest: [...changes.slice(0, at), ...rest] };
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

function renameEdit(
  root: string,
  e: Edit,
  flaws: ReadonlySet<string>,
  doc: Doc,
  seen: Doc,
  history: History,
  shown: Shown,
): Done {
  const was = e.layout!,
    now = newName(e.value);
  if (was === now) return done(e.file, seen.rev, null, history);
  const from = fromFor(doc, was);
  const changed = renameIn([doc, ...pagesOf(root, shown)], was, now, from, true, null);
  const seenDeck =
    seen === doc
      ? null
      : renameIn([{ ...seen, raw: structuredClone(seen.raw) }], was, now, from, true, null)[0]!;
  const texts = changed.map(d => patchForge(d.text, d.raw)),
    cuts = changed.map((d, k) => cutIn(d.key, d.text, texts[k]!));
  const stored = new Map(changed.map((d, k) => [d.file, store(root, d, shown, texts[k])]));
  const rev = seenDeck
    ? shown.keep(DECK_FILE, patchForge(seenDeck.text, seenDeck.raw))
    : stored.get(DECK_FILE)!;
  const revs = Object.fromEntries([
    [DECK_FILE, rev],
    ...changed
      .slice(1)
      .filter(p => e.revs?.[p.file] === p.rev)
      .map(p => [p.file, stored.get(p.file)!]),
  ]);
  const change: Change = {
    id: changeId(),
    ts: stamp(),
    by: e.by,
    op: "rename",
    file: DECK_FILE,
    layout: now,
    lang: "",
    block: PAGE,
    steps: [],
    cuts,
    rename: { was, ...(from === undefined ? {} : { from }) },
  };
  remember(root, flaws, history, change, null);
  return { ...done(e.file, rev, change, history), files: [...stored.keys()], revs };
}

const isCount = (v: Json | undefined) => typeof v === "number" && Number.isInteger(v) && v > 0;

const isFiles = (v: Json | undefined) =>
  Array.isArray(v) && v.every(f => typeof f === "string" && f !== DECK_FILE && isSource(f));

function checkPageOp(body: Raw, listed: boolean): void {
  if (!isFiles([body.file!])) throw new BadRequest("整页的操作，file 要写 pages/某页.forge");
  if (
    VARIED.includes(body.op as Op) &&
    (variantIn(body.file as string) ||
      !(isCount(body.n) || (body.op === "variant-add" && body.n === undefined)))
  )
    throw new BadRequest(
      "方案的操作，file 要写页面文件；n 要写方案几，加方案时写照哪一个加，不写就照正在用的",
    );
  if (listed && !isFiles(body.pages))
    throw new BadRequest("pages 要写现在全部页面文件的列表，按顺序");
  if (
    body.op === "page-add" &&
    (!isFiles([body.after!]) ||
      !(body.value === null || (typeof body.value === "string" && body.value)))
  )
    throw new BadRequest("新建页要写 after：放在哪一页后面；value：版式的名字，不用版式写 null");
  if (body.op === "page-add" && body.kit !== undefined && !SAMPLES.some(s => s.name === body.kit))
    throw new BadRequest(
      `kit 要写样页的名字，不照样页就不写。有 ${SAMPLES.map(s => s.name).join("、")}`,
    );
  if (
    body.op === "page-copy" &&
    !(isFiles([body.of!]) && (body.after === undefined || isFiles([body.after])))
  )
    throw new BadRequest("复制页要写 of：复制哪一页；after：放在哪一页后面");
  if (
    body.added !== undefined &&
    !(body.op === "page-del" && typeof body.added === "string" && body.added)
  )
    throw new BadRequest("added 只在删页时写，写加这一页的那条改动的编号");
  if (
    body.op === "page-order" &&
    !(
      isFiles(body.value) &&
      isFiles(body.moved) &&
      (body.moved as Json[]).length &&
      (body.under === undefined || isFiles([body.under]))
    )
  )
    throw new BadRequest(
      "调顺序要写 value：全部页面文件的新顺序；moved：挪了哪几页；under：挪到哪一节的最前面，写那一节里的一页，不是就不写",
    );
}

function parseEdit(body: Json): Edit {
  if (!isRaw(body)) throw new BadRequest("要的是一个 JSON 对象");
  if (!OPS.includes(body.op as Op)) throw new BadRequest(`op 只能是 ${OPS.join("、")}`);
  const paged = PAGED.includes(body.op as Op),
    listed = LISTS.includes(body.op as Op);
  for (const k of body.op === "page-add" ||
  body.op === "page-order" ||
  VARIED.includes(body.op as Op)
    ? ["file"]
    : paged
      ? ["file", "rev"]
      : body.op === "add" || body.op === "paste" || body.op === "notes"
        ? ["file", "rev", "lang"]
        : ["file", "rev", "lang", "id"])
    if (typeof body[k] !== "string" || !body[k]) throw new BadRequest(`要写 ${k}`);
  if (
    body.layout !== undefined &&
    (typeof body.layout !== "string" || !body.layout || body.file !== DECK_FILE)
  )
    throw new BadRequest(`layout 要写版式的名字，只在 file 是 ${DECK_FILE} 时写`);
  if (SHEETS.includes(body.op as Op) && body.file !== DECK_FILE)
    throw new BadRequest(`新建、复制、删除版式要写 file: ${DECK_FILE}`);
  if ((body.op === "layout-copy" || body.op === "layout-del") && body.layout === undefined)
    throw new BadRequest("要写 layout：复制或删除哪个版式");
  if (
    listed ||
    VARIED.includes(body.op as Op) ||
    COUNTED.includes(body.op as Op) ||
    body.op === "notes"
  )
    checkPageOp(body, listed);
  for (const [ops, want] of [
    [MARKS, READERS],
    [["notes"], NOTE_LIST],
  ] as const) {
    const fault = ops.some(op => op === body.op) ? want.fault(body.value) : null;
    if (fault) throw new BadRequest(`value ${fault.at}${fault.says}`);
  }
  if (
    body.op === "look" &&
    (body.file !== DECK_FILE || body.layout !== undefined || !lookNamed(body.value))
  )
    throw new BadRequest(
      `换风格要写 file: ${DECK_FILE}；value 要写风格的名字，有 ${LOOKS.map(l => l.name).join("、")}`,
    );
  if (body.op === "rename" && body.layout === undefined)
    throw new BadRequest(`改版式的名字要写 file: ${DECK_FILE} 和 layout: 现在的名字`);
  if (
    body.revs !== undefined &&
    !(isRaw(body.revs) && Object.values(body.revs).every(r => typeof r === "string"))
  )
    throw new BadRequest('revs 要写成 {"文件": "版本"}');
  if (body.by !== undefined && typeof body.by !== "string") throw new BadRequest("by 要写成文字");
  if (body.join !== undefined && typeof body.join !== "string")
    throw new BadRequest("join 要写上一步改动的编号");
  for (const [k, ops] of [
    ["batch", ["text", "notes"]],
    ["what", ["text", "notes", "paste"]],
  ] as const)
    if (
      body[k] !== undefined &&
      !(ops.some(op => op === body.op) && typeof body[k] === "string" && body[k])
    )
      throw new BadRequest(`${k} 要写成文字，只在 op 是 ${ops.join("、")} 时写`);
  if (
    body.note === undefined
      ? body.op === "variant-note"
      : !(
          typeof body.note === "string" &&
          (body.op === "variant-note" || (body.op === "variant-add" && body.note))
        )
  )
    throw new BadRequest(
      "note 要写成文字，只在 op 是 variant-add、variant-note 时写；variant-note 一定要写，清掉说明就写空的",
    );
  if (body.op === "variant-order" && !isCount(body.to))
    throw new BadRequest("挪方案要写 to：挪到第几个，从 1 数");
  const cell = body.cell;
  if (
    cell !== undefined &&
    body.op !== "chart" &&
    !(
      body.op === "text" &&
      Array.isArray(cell) &&
      cell.length === 2 &&
      cell.every(n => typeof n === "number" && Number.isInteger(n) && n >= 0)
    )
  )
    throw new BadRequest("cell 要写 [行, 格]，从 0 数，只在 op 是 text 时写");
  if ((body.op === "para-move" || body.op === "row-move") && body.to === undefined)
    throw new BadRequest("挪的时候要写 to：挪到第几个，从 0 数");
  if (body.op === "set") {
    const field =
      typeof body.key === "string" && Object.hasOwn(STYLES, body.key) ? STYLES[body.key]! : null;
    if (!field) throw new BadRequest(`key 只能是 ${Object.keys(STYLES).join("、")}`);
    const fault = field.value.fault(body.value);
    if (fault) throw new BadRequest(`value ${fault.says}`);
  }
  if (body.op === "chart") {
    const fault = malformed(body);
    if (fault) throw new BadRequest(fault);
  }
  if (WEBBED.includes(body.op as Op)) {
    const { html, was, value, at, seen } = body,
      words = list(text);
    if (typeof html !== "string") throw new BadRequest("改网页块要写 html：网页的路径");
    if (body.op === "web-source" && [was, value].some(said => typeof said !== "string"))
      throw new BadRequest("改源码要写 was：读到的版本；value：改成什么");
    if (body.op === "web-text") {
      if (!list(words).fits(seen))
        throw new BadRequest("改字要写 seen：页面上这份网页的每一句，一句里分几段字就写几段");
      const line = typeof at === "number" ? seen[at] : undefined;
      if (!line) throw new BadRequest("at 要写第几句，从 0 数");
      if (!words.fits(value) || value.length !== line.length)
        throw new BadRequest("value 要写改成什么，和 seen 里这一句的段数一样多");
    }
  }
  if (body.op === "add") {
    const fault = NEW.fault(body.value);
    if (fault) throw new BadRequest(`value ${fault.at}${fault.says}`);
    if (body.id !== undefined && (typeof body.id !== "string" || !body.id))
      throw new BadRequest("id 要写成文字；不写就由服务起");
  }
  if (body.op === "paste") {
    const fault = PASTED.fault(body.value);
    if (fault) throw new BadRequest(`value ${fault.at}${fault.says}`);
    const { ids } = body,
      count = slotsOf(body.value as Pasted).size;
    if (
      ids !== undefined &&
      !(
        Array.isArray(ids) &&
        ids.length === count &&
        new Set(ids).size === count &&
        ids.every(id => typeof id === "string" && id)
      )
    )
      throw new BadRequest(`ids 要写 ${count} 个不重的 id；不写就由服务起`);
  }
  return {
    ...(body as Omit<Edit, "by">),
    ...(paged ? { lang: "", id: PAGE } : body.op === "notes" ? { id: PAGE } : {}),
    by: (body.by as string | undefined) ?? "",
  };
}

function pagePart(
  op: Recorded,
  lang: string,
): { name: string; read: (raw: Raw) => Json | undefined } {
  if (HIDES.includes(op)) return { name: "隐藏", read: raw => raw.hidden };
  if (op === "page-section") return { name: "节", read: raw => raw.section };
  if (op === "transition") return { name: "切换", read: raw => raw.transition };
  if (op === "page-for") return { name: "「给谁看」", read: raw => raw.for };
  if (op === "notes") return { name: "讲稿", read: raw => notesIn(raw, lang) };
  if (op === "look")
    return { name: "主题色和文字样式", read: raw => [raw.theme ?? null, raw.styles ?? null] };
  return { name: "版式", read: raw => raw.layout };
}

function seenDoc(doc: Doc, edit: Edit, shown: Shown): Doc {
  if (edit.rev === doc.rev) return doc;
  const then = shown.text(doc.file, edit.rev);
  if (then === undefined)
    throw new Conflict(`${doc.file} 在外面改过了，页面上的还是旧的。等页面换上新内容再改`, doc.rev);
  const seen: Doc = { ...doc, rev: edit.rev, text: then, raw: parseRaw(then, doc.file) };
  if (edit.id === PAGE) {
    const part = pagePart(edit.op, edit.lang);
    if (!same(part.read(seen.raw), part.read(doc.raw)))
      throw new Conflict(
        `${doc.file} 的${part.name}在外面改过了，没写。等页面换上新内容再改`,
        doc.rev,
      );
    return seen;
  }
  for (const id of edit.ids ?? [edit.id]) {
    const moved = doc.langs.filter(l => !same(blockIn(seen, l, id), blockIn(doc, l, id)));
    if (moved.length)
      throw new Conflict(
        `${label(doc.part, moved.join("、"), id)} 在外面改过了，没写。等页面换上新内容再改`,
        doc.rev,
      );
  }
  return seen;
}

const bothWays = (history: History) => [...history.applied, ...history.undone];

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

export const takesTold = (root: string): Pick<ReturnType<typeof listing>, "said"> => ({
  said: saidIn(readHistory(root).applied),
});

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

function remember(
  root: string,
  was: ReadonlySet<string>,
  history: History,
  change: Change,
  into: Change | null,
  wanted = true,
): void {
  const { flaws } = flawsTurned(
    new Set(into?.flaws).symmetricDifference(was),
    flawsOf(stateNow(root)),
  );
  if (flaws) change.flaws = flaws;
  if (into) history.applied.pop();
  if (wanted) history.applied.push(change);
  history.undone = [];
  writeHistory(root, history);
}

function writeHistory(root: string, history: History): void {
  keepIn(root, [HISTORY, NOTES]);
  mkdirSync(join(root, "review"), { recursive: true });
  write(join(root, HISTORY), JSON.stringify(history, null, 2) + "\n");
  write(join(root, NOTES), changesMd(root, history));
}

function returned(path: string, was: Buffer | null, now: Buffer | null): boolean {
  const spare = `${path}.tmp`;
  try {
    rmSync(spare, { force: true });
    if (was === null) {
      if (now) rmSync(path);
    } else if (!now?.equals(was)) {
      writeFileSync(spare, was);
      renameSync(spare, path);
    }
    return true;
  } catch (e) {
    if (plainMessage(e) === null) throw e;
    return false;
  }
}

export function allOrNothing<T>(
  root: string,
  shown: Shown,
  files: readonly Pick<Files[number], "path">[],
  job: () => T,
): T {
  keepIn(root, [HISTORY, NOTES]);
  const review = join(root, "review"),
    probe = join(existsSync(review) ? review : root, ".changes.json.tmp");
  const paths = () =>
    new Set([
      ...forgeFiles(root),
      ...variantFiles(root),
      ...recordFiles(root),
      HISTORY,
      NOTES,
      ...files.map(f => f.path),
    ]);
  const bytesOf = (path: string) =>
    statSync(join(root, path), { throwIfNoEntry: false })?.isFile()
      ? readFileSync(join(root, path))
      : null;
  const before = new Map([...paths()].map(path => [path, bytesOf(path)])),
    back = shown.held();
  try {
    writeFileSync(probe, before.get(HISTORY) ?? "");
    rmSync(probe);
    return job();
  } catch (e) {
    back();
    const stuck = [...new Set([...before.keys(), ...paths()])].filter(
      path => !returned(join(root, path), before.get(path) ?? null, bytesOf(path)),
    );
    if (stuck.length)
      throw new DeckError(
        `${plainMessage(e) ?? String(e)}；${stuck.join("、")} 也没能退回改之前的样子。先看磁盘是不是满了、文件夹能不能写，再从存档里退回`,
      );
    throw e;
  }
}

let seq = 0;

function changeId(): string {
  return "c" + Date.now().toString(36) + (seq++ % 1296).toString(36).padStart(2, "0");
}

const isCopying = ({ pages, sheet, variants, copied }: Change) =>
  (pages?.of ?? sheet?.of ?? variants?.from ?? copied) !== undefined;

export function bornAt({ id, ts }: Change): number {
  return /^c[0-9a-z]{10}$/.test(id) ? parseInt(id.slice(1, -2), 36) : Date.parse(ts);
}

const stamp = () => new Date().toISOString().slice(0, 19) + "Z";

export type Done = {
  file: string;
  rev: string;
  change: Change | null;
  undo: Change | null;
  redo: Change | null;
  files?: string[];
  made?: string[];
  revs?: Record<string, string>;
  pages?: string[];
  moves?: Record<string, string>;
  stays?: string;
  web?: WebState;
};
export type Undone = {
  files: string[];
  undone: number;
  left: number;
  gone: { page: string; variant?: number; n: number }[];
};

function done(file: string, rev: string, change: Change | null, history: History): Done {
  return {
    file,
    rev,
    change,
    undo: history.applied.at(-1) ?? null,
    redo: history.undone.at(-1) ?? null,
  };
}

export function editState(
  root: string,
  shown: Shown,
): {
  revs: Record<string, string>;
  raws: Record<string, Raw>;
  pages: string[];
  taken: string[];
  variants: Record<string, Group>;
  undo: Change | null;
  redo: Change | null;
} {
  const history = readHistory(root),
    aside = variantFiles(root).filter(file => rawIn(root, file) !== null);
  const texts = [...forgeFiles(root), ...aside].map(f => [f, textAt(join(root, f))] as const);
  const revs = Object.fromEntries(texts.map(([f, t]) => [f, shown.keep(f, t)]));
  const raws = Object.fromEntries(texts.map(([f, t]) => [f, parseRaw(t, f)]));
  return {
    revs,
    raws,
    pages: pagesNow(root),
    variants: groupsShown(root, orderIn(history.applied)),
    taken: namesUsed(root, [...history.applied, ...history.undone]),
    undo: history.applied.at(-1) ?? null,
    redo: history.undone.at(-1) ?? null,
  };
}

export function seenRaws(shown: Shown, { file, rev, revs = {} }: Done): Record<string, Raw> {
  const texts = Object.entries({ [file]: rev, ...revs }).map(
    ([f, r]) => [f, shown.text(f, r)] as const,
  );
  return Object.fromEntries(
    texts.flatMap(([f, text]) => (text === undefined ? [] : [[f, parseRaw(text, f)] as const])),
  );
}

export function pageState(root: string, file: string, shown: Shown): { rev: string; raw: Raw } {
  checkFile(root, file);
  const text = textAt(join(root, file));
  return { rev: shown.keep(file, text), raw: parseRaw(text, file) };
}

function withId(
  root: string,
  e: Edit,
  doc: Doc,
  deck: Raw,
  pages: () => Raw[],
  staged: () => Raw[],
): Edit {
  if (e.op !== "add" && e.op !== "paste") return e;
  const layout =
    isRaw(deck.layouts) && typeof doc.raw.layout === "string"
      ? deck.layouts[doc.raw.layout]
      : undefined;
  const here = new Set(
    [
      doc.raw,
      ...(doc.part.kind === "page" ? [deck.master ?? null, layout ?? null] : pages()),
    ].flatMap(idsWithin),
  );
  const given = e.op === "paste" ? e.ids : e.id === undefined ? undefined : [e.id],
    taken = given?.find(id => here.has(id));
  if (taken !== undefined)
    throw new Conflict(
      `已经有一块的 id 是 ${taken}，加不了。换一个 id，或者不写，由服务起`,
      doc.rev,
    );
  const fresh = idMaker(root, () => [e.value ?? null, ...staged()]),
    ids = given ?? (e.op === "paste" ? idsFor(e.value as Pasted, here, fresh) : [fresh()]);
  return { ...e, id: ids[0]!, ...(e.op === "paste" ? { ids } : {}) };
}

function stepsFor(root: string, doc: Doc, e: Edit, deck: Raw): Step[] {
  if (SHARING.includes(e.op) && variantIn(doc.file))
    throw new BadRequest("隐藏、节、切换、整页给谁看，一页的几个方案共用，file 要写页面文件");
  if (e.op === "layout") return layoutSteps(deck, doc, e);
  if (e.op === "transition") return transitionSteps(doc, e);
  if (e.op === "look") return lookSteps(doc, e);
  if (HIDES.includes(e.op)) return hideSteps(doc, e);
  if (e.op === "page-section") return sectionSteps(doc, e);
  if (e.op === "page-for") return markSteps(root, doc, e);
  if (!doc.langs.includes(e.lang)) throw new BadRequest(`lang 只能是 ${doc.langs.join("、")}`);
  if (e.op === "add") return addSteps(root, deck, doc, e);
  if (e.op === "paste") return pasteSteps(root, deck, doc, e);
  if (e.op === "notes") return noteSteps(root, doc, e);
  const block = blockIn(doc, e.lang, e.id);
  if (!block)
    throw new Conflict(`${label(doc.part, e.lang, e.id)} 不在了，等页面换上新内容再改`, doc.rev);
  if (block.keep !== undefined && e.op !== "delete")
    throw new Conflict("这是原件（模板里搬不过来的东西），只能删，不能挪、不能改");
  if (e.op === "for") return markSteps(root, doc, e);
  return stepsOf(root, doc, e, block, deck).filter(s => s.key === undefined || !same(s.old, s.new));
}

const PLACING: readonly Op[] = ["bbox", "line", "add", "paste"];
function withinReach(doc: Doc, e: Edit, steps: readonly Step[], deck: Raw): void {
  if (!PLACING.includes(e.op)) return;
  const size = [deck.width as number, deck.height as number] as const,
    placed = e.ids ?? [e.id];
  const far = (block: Raw) => {
    const box = reachOf(block);
    return box !== null && tooFar(box, size) && placed.some(id => find([block], id));
  };
  if (
    new Set(steps.map(s => s.lang))
      .values()
      .some(lang => blocksOf(doc.raw, doc.part, lang)?.some(far))
  )
    throw new Conflict(TOO_FAR);
}

function notesChanged(s: Step): [Raw[], Raw[]] {
  const [was, now] = [s.old, s.new].map(v => (Array.isArray(v) ? (v as Raw[]) : [])) as [
    Raw[],
    Raw[],
  ];
  let top = 0,
    tail = 0;
  while (top < Math.min(was.length, now.length) && same(was[top], now[top])) top++;
  while (
    tail < Math.min(was.length, now.length) - top &&
    same(was.at(-1 - tail), now.at(-1 - tail))
  )
    tail++;
  return [was.slice(top, was.length - tail), now.slice(top, now.length - tail)];
}

function whatOf(root: string, doc: Doc, e: Edit, steps: readonly Step[]): string | undefined {
  if (MARKS.includes(e.op))
    return readerWords(versionsOf(root, doc.langs), e.value as string[] | null);
  if (e.op === "notes") {
    const [was, now] = notesChanged(steps[0]!);
    return now.length && plain(was) === plain(now)
      ? readerWords(versionsOf(root, doc.langs), readersOf(now[0]!.for))
      : undefined;
  }
  if (e.op === "page-section")
    return recorded(
      steps[0]!.old === undefined
        ? SAID.sectionAdded
        : steps[0]!.new === undefined
          ? SAID.sectionRemoved
          : SAID.sectionRenamed,
    );
  if (e.op === "add") return addedWhat(e.value as New);
  if (e.op === "paste")
    return recorded(SAID.pasted, { n: steps.filter(s => s.lang === e.lang).length });
  if (e.op === "set") return STYLES[e.key!]!.what;
  if (e.op === "look") return recorded(SAID.look, { title: lookNamed(e.value)!.title.zh });
  if (e.op === "chart")
    return chartWhat(steps[0]!.old as Raw, steps[0]!.new as Raw, e as unknown as ChartEdit);
  if (e.op === "image" && steps[0]?.key === "poster")
    return recorded(e.value === null ? SAID.stillRemoved : SAID.stillSwapped);
  if (e.op !== "bbox") return undefined;
  const mine = steps.find(s => s.lang === e.lang && s.key === "bbox");
  const size = (v: Json | undefined) => (Array.isArray(v) ? JSON.stringify(v.slice(2)) : "");
  return mine && mine.old !== undefined && size(mine.old) !== size(mine.new)
    ? recorded(SAID.resized)
    : undefined;
}

function resumed(before: readonly Step[], steps: readonly Step[]): Step[] {
  return steps.map(s => {
    const prev = before.find(x => x.lang === s.lang && x.key === s.key)?.prev;
    return prev === undefined ? s : { prev, ...s };
  });
}

function joinSteps(before: readonly Step[], steps: readonly Step[]): Step[] {
  const out = before.map(s => ({ ...s }));
  for (const s of steps) {
    const was = out.find(x => x.lang === s.lang && x.key === s.key);
    if (was)
      Object.assign(
        was,
        { new: s.new },
        was.prev === undefined && s.prev !== undefined ? { prev: s.prev } : {},
      );
    else out.push(s);
  }
  return out.filter(s => !same(s.old, s.new));
}

export function edit(root: string, body: Json, shown: Shown): Done {
  const given = parseEdit(body);
  return allOrNothing(root, shown, [], () => written(root, given, shown));
}

function written(root: string, given: Edit, shown: Shown): Done {
  const history = readHistory(root),
    was = flawsOf(stateNow(root));
  if (LISTS.includes(given.op)) return listEdit(root, given, was, history, shown);
  if (VARIED.includes(given.op)) return variantEdit(root, given, was, history, shown);
  const doc = load(root, given, shown),
    deck = deckRaw(root);
  if (!PAGED.includes(given.op) && !doc.langs.includes(given.lang))
    throw new BadRequest(`lang 只能是 ${doc.langs.join("、")}`);
  const e = withId(
    root,
    given,
    doc,
    deck,
    () => [
      ...pagesNow(root).map(f => pageRaw(root, f)),
      ...variantFiles(root)
        .map(f => rawIn(root, f))
        .filter(isRaw),
    ],
    () => [],
  );
  const seen = seenDoc(doc, e, shown);
  if (e.op === "rename") return renameEdit(root, e, was, doc, seen, history, shown);
  if (SHEETS.includes(e.op)) return sheetEdit(root, e, was, doc, seen, history, shown);
  if (WEBBED.includes(e.op)) return webEdit(root, e, was, doc, seen, history, shown);
  const last = history.applied.at(-1),
    found = stepsFor(root, doc, e, deck),
    file = seatsNow(root).held(doc.file, e.op);
  if (!found.length) return done(e.file, seen.rev, null, history);
  const into =
    last &&
    last.id === e.join &&
    JOINABLE.includes(e.op) &&
    last.op === e.op &&
    (e.op !== "set" || last.what === whatOf(root, doc, e, found)) &&
    last.file === file &&
    last.layout === e.layout &&
    last.block === e.id &&
    last.lang === e.lang &&
    last.by === e.by
      ? last
      : null;
  const steps = into ? resumed(into.steps, found) : found;
  const moved = (lang: string) => label(doc.part, lang, e.id);
  apply(doc, e.id, steps, true, moved);
  withinReach(doc, e, steps, deck);
  if (HIDES.includes(e.op)) allThere(doc);
  if (COUNTED.includes(e.op))
    leftOver(
      root,
      doc.langs,
      readPages(root).map(f => (f === doc.file ? doc.raw : pageRaw(root, f))),
    );
  const text = patchForge(doc.text, doc.raw),
    rev = store(root, doc, shown, text);
  const beside = SHARING.includes(e.op)
    ? aligned(root, [doc], shown).map(d => ({ doc: d, text: patchForge(d.text, d.raw) }))
    : [];
  const revs = Object.fromEntries(beside.map(b => [b.doc.file, store(root, b.doc, shown, b.text)]));
  const cuts = [{ doc, text }, ...beside].flatMap(b => {
    const joined = into?.cuts?.find(c => (c.page ?? "") === b.doc.key),
      start = !into ? b.doc.text : joined ? spliced(b.doc.text, turnedCut(joined.cut)) : null;
    return start === null ? [] : [cutIn(b.doc.key, start, b.text)];
  });
  if (seen !== doc) apply(seen, e.id, steps, true, moved);
  const all = into ? joinSteps(into.steps, steps) : steps;
  const what = e.what ?? whatOf(root, doc, e, all),
    copied = copiedFrom(e);
  const change: Change = {
    id: into?.id ?? changeId(),
    ts: stamp(),
    by: e.by,
    op: e.op,
    ...whereOf(doc.part),
    file,
    lang: e.lang,
    block: e.id,
    steps: all,
    ...(cuts.length ? { cuts } : {}),
    ...(e.batch === undefined ? {} : { batch: e.batch }),
    ...(what ? { what } : {}),
    ...(copied ? { copied } : {}),
  };
  remember(root, was, history, change, into, all.length > 0);
  const said = done(
    e.file,
    seen === doc ? rev : shown.keep(e.file, patchForge(seen.text, seen.raw)),
    change,
    history,
  );
  return beside.length ? { ...said, files: [e.file, ...Object.keys(revs)], revs } : said;
}

function webFile(root: string, path: Json | undefined): string {
  refuse(
    [wrongFile(onDisk(root), path, "html", "assets/web/demo.html", HTML, " HTML 文件")].filter(
      why => why !== null,
    ),
  );
  if (lstatSync(join(root, path as string)).isSymbolicLink())
    throw new Conflict(`${path} 是指向另一份文件的链接，在这里改不了。去改它指向的那一份`);
  return path as string;
}

function webCut(root: string, doc: Doc, e: Edit, read: (path: string) => string) {
  const block = blockIn(doc, e.lang, e.id),
    late = (what: string) => new Conflict(`${what}在外面改过了，没写。等页面换上新内容再改`);
  if (!block || block.html !== e.html) throw late(`${label(doc.part, e.lang, e.id)} `);
  const path = webFile(root, block.html),
    before = read(path),
    whole = (typed: string) =>
      before.includes("\r\n") && !typed.includes("\r\n") ? typed.replaceAll("\n", "\r\n") : typed,
    current = e.op === "web-text" ? same(textsOf(linesIn(before)), e.seen) : sha1(before) === e.was;
  if (!current) throw late(`${path} `);
  const cut =
      e.op === "web-text"
        ? lineCut(before, e.at!, e.value as string[])
        : narrowed(before, whole(e.value as string)),
    after = spliced(before, cut)!;
  if (e.op === "web-source") {
    const faults = (html: string) => blockFaults(withPage(onDisk(root), path, html), block),
      known = faults(before);
    refuse(faults(after).filter(why => !known.includes(why)));
  }
  return { path, before, after, cut };
}

function putWeb(root: string, path: string, html: string): WebState {
  keepIn(root, [path]);
  write(join(root, path), html);
  return webState(path, html);
}

function webEdit(
  root: string,
  e: Edit,
  was: ReadonlySet<string>,
  doc: Doc,
  seen: Doc,
  history: History,
  shown: Shown,
): Done {
  const { path, before, after, cut } = webCut(root, doc, e, path => htmlAt(root, path));
  if (before === after) return done(e.file, seen.rev, null, history);
  const change: Change = {
    id: changeId(),
    ts: stamp(),
    by: e.by,
    op: e.op,
    ...whereOf(doc.part),
    file: seatsNow(root).held(doc.file, e.op),
    lang: e.lang,
    block: e.id,
    steps: [],
    web: { path, was: sha1(before), now: sha1(after), cut },
  };
  return allOrNothing(root, shown, [{ path }], () => {
    const web = putWeb(root, path, after);
    remember(root, was, history, change, null);
    return { ...done(e.file, seen.rev, change, history), made: [path], web };
  });
}

const websOn = (path: string, changes: readonly Change[]): Change[] =>
  changes.filter(c => c.web?.path === path);
const apart = (c: Change, later: readonly Change[]) =>
  !later.length || [c, ...later].every(({ op }) => op === "web-text");

function webTurned(
  root: string,
  c: Change,
  web: Web,
  forward: boolean,
  since: readonly Change[],
): Rewound {
  const path = webFile(root, web.path),
    later = websOn(path, since),
    verb = forward ? "重做" : "撤销";
  if (!apart(c, later))
    throw new Conflict(`${path} 改过源码，要从最近的一条往回撤销。先撤销这一条后面的那几条`);
  const turn = takenBack(
    htmlAt(root, path),
    forward ? flipped(web) : web,
    later.map(x => x.web!),
  );
  if (!turn)
    throw new Conflict(`${path} 在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`);
  c.web = forward ? flipped(turn.web) : turn.web;
  later.forEach((x, k) => (x.web = turn.later[k]!));
  return {
    rev: "",
    files: [seatsNow(root).of(c)],
    made: [path],
    web: putWeb(root, path, turn.html),
  };
}

function webStands(
  root: string,
  c: Change,
  web: Web,
  since: readonly Change[],
  read: Map<string, string | null>,
): boolean {
  const after = websOn(web.path, since),
    later = after.map(x => x.web!);
  if (!apart(c, after)) return false;
  if (!read.has(web.path)) {
    try {
      read.set(web.path, sha1(htmlAt(root, webFile(root, web.path))));
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      read.set(web.path, null);
    }
  }
  return lifted(web, later) !== null && (later.at(-1) ?? web).now === read.get(web.path);
}

function seatIn(group: Group, page: string, n: number): string {
  const seat = group.all.find(v => v.n === n);
  if (!seat)
    throw new Conflict(
      `${page} 这一页没有方案 ${n}，有的是方案 ${group.all.map(v => v.n).join("、")}`,
    );
  return seat.file;
}

function variantEdit(
  root: string,
  e: Edit,
  was: ReadonlySet<string>,
  history: History,
  shown: Shown,
): Done {
  if (!readPages(root).includes(e.file))
    throw new Conflict(`${e.file} 不在了，等页面换上新内容再改`);
  const page = pageName(e.file),
    group = groupOf(root, e.file),
    from = e.op === "variant-add" ? (e.n ?? group.use) : group.use;
  const used = [
    ...group.all.map(v => v.n),
    ...history.applied.filter(c => c.variants && pageName(c.file) === page).map(c => c.variants!.n),
    ...history.applied
      .flatMap(c => seatsAt((c.take ?? c.restore)?.numbers ?? [], page))
      .map(seat => seat.n),
  ];
  const n = e.op === "variant-add" ? Math.max(...used) + 1 : e.n!,
    source = seatIn(group, page, e.op === "variant-add" ? from : n);
  const noted = e.op === "variant-note",
    moved = e.op === "variant-order",
    note = e.note?.replace(/\s+/g, " ").trim() ?? "";
  if (noted && (saidIn(history.applied)[page]?.[n]?.note ?? "") === note)
    return done(e.file, "", null, history);
  const seats = inOrder(group.all, orderIn(history.applied)[page]).map(v => v.n),
    order = placed(seats, n, e.to ?? 1);
  if (moved && isDeepStrictEqual(order, seats)) return done(e.file, "", null, history);
  if (!fileless(e.op) && e.op !== "variant-add" && n === group.use) {
    if (e.op === "variant-use") return done(e.file, "", null, history);
    throw new Conflict(`方案 ${n} 正在用，不能删。先用别的方案，再删它`);
  }
  const variants = noted
    ? { n, note }
    : moved
      ? { n, order }
      : e.op === "variant-use"
        ? { n, from }
        : {
            n,
            ...(e.op === "variant-add" ? { from, ...(note ? { note } : {}) } : {}),
            body: load(root, { file: source }, shown).text,
          };
  const change: Change = {
    id: changeId(),
    ts: stamp(),
    by: e.by,
    op: e.op,
    file: e.file,
    lang: "",
    block: PAGE,
    steps: [],
    variants,
  };
  const { rev, ...wrote } = turnVariant(root, shown, change, true, "", []);
  remember(root, was, history, change, null);
  return { ...done(e.file, rev, change, history), ...wrote };
}

function turnVariant(
  root: string,
  shown: Shown,
  c: Change,
  forward: boolean,
  verb: string,
  known: readonly string[],
): Rewound {
  const page = pageName(c.file),
    { n, from, body } = c.variants!;
  if (!pagesNow(root).includes(c.file)) throw new Conflict(`${page} 这一页已经不在了，${verb}不了`);
  keepIn(root, ["pages"]);
  const group = groupOf(root, c.file),
    there = (k: number) => group.all.some(v => v.n === k),
    doc = load(root, { file: c.file }, shown);
  if (fileless(c.op)) return { rev: doc.rev, files: [] };
  if (c.op === "variant-use") {
    const [was, now] = forward ? [from!, n] : [n, from!];
    if (group.use !== was)
      throw new Conflict(
        `${page} 这一页后来又换过方案，现在用的是方案 ${group.use}，${verb}不了。先${verb === "重做" ? "换回" : "撤销后面那几条，或者先换回"}方案 ${was}`,
      );
    if (!there(now)) throw new Conflict(`${page} 的方案 ${now} 已经不在了，${verb}不了`);
    return putInUse(root, shown, c, doc, group, now, forward, verb || "换", known);
  }
  if ((c.op === "variant-add") === forward) {
    if (there(n)) throw new Conflict(`${page} 这一页已经有方案 ${n} 了，${verb}不了`);
    const file = variantFile(page, n),
      raw = parseRaw(body!, file);
    if (typeof raw.layout === "string") layoutThere(deckRaw(root), raw.layout);
    const text = align(doc.raw, raw) ? patchForge(body!, raw) : body!;
    write(join(root, file), text);
    return { rev: doc.rev, files: [c.file, file], revs: { [file]: shown.keep(file, text) } };
  }
  if (!there(n)) throw new Conflict(`${page} 的方案 ${n} 已经不在了，${verb}不了`);
  if (n === group.use)
    throw new Conflict(`${page} 现在用的就是方案 ${n}，${verb}不了。先换成别的方案`);
  const file = variantFile(page, n);
  if (!sameVariant(pageRaw(root, file), body!))
    throw new Conflict(
      `${page} 的方案 ${n} 在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`,
    );
  rmSync(join(root, file));
  return { rev: doc.rev, files: [c.file, file] };
}

function sameVariant(now: Raw, then: string): boolean {
  const own = (raw: Raw) =>
    Object.fromEntries(Object.entries(raw).filter(([key]) => !isShared(key)));
  return isDeepStrictEqual(own(now), own(JSON.parse(then) as Raw));
}

function putInUse(
  root: string,
  shown: Shown,
  c: Change,
  doc: Doc,
  group: Group,
  n: number,
  forward: boolean,
  verb: string,
  known: readonly string[],
): Rewound {
  const page = pageName(c.file),
    next = load(root, { file: seatIn(group, page, n) }, shown),
    aside = variantFile(page, group.use);
  if (existsSync(join(root, aside)))
    throw new Conflict(
      `${page} 现在用的是方案 ${group.use}，可是又有一个 ${aside}，${verb}不了。先把这个文件挪走`,
    );
  if (forward) {
    const before = next.text;
    delete c.cuts;
    if (align(doc.raw, next.raw)) {
      const text = patchForge(before, next.raw);
      store(root, next, shown, text);
      c.cuts = [cutIn(next.key, before, text)];
    }
    allThere(next);
    const now = stateNow(root);
    mustStand(now, { ...now, raws: new Map([...now.raws, [c.file, next.raw]]) }, known, verb);
  }
  renameSync(join(root, c.file), join(root, aside));
  renameSync(join(root, next.file), join(root, c.file));
  const record = writeUse(root, page, n),
    cut = forward ? undefined : c.cuts?.[0]?.cut;
  if (cut) {
    const then = load(root, { file: aside }, shown),
      text = spliced(then.text, turnedCut(cut));
    if (text !== null) store(root, then, shown, text);
  }
  const revs = Object.fromEntries(
    [c.file, aside].map(file => [file, shown.keep(file, textAt(join(root, file)))]),
  );
  return { rev: revs[c.file]!, files: [c.file, aside, next.file, record], revs };
}

export type Preview = {
  file: string;
  raw: Raw;
  given: ReadonlyMap<string, Raw>;
  pages: string[];
  added: { at: number; id: string; ids?: string[] }[];
  failed: { at: number; error: string } | null;
  spare: Record<string, string>;
  webs: ReadonlyMap<string, string>;
};

type Desk = {
  docOf: (file: Json | undefined) => Doc;
  docs: ReadonlyMap<string, Doc>;
  pages: () => string[];
  added: Preview["added"];
  spare: Preview["spare"];
  webs: Preview["webs"];
  run: (ops: readonly Json[]) => Preview["failed"];
  typeIn: (texts: readonly Json[]) => void;
};

function desk(root: string, home: string | undefined, shown: Shown): Desk {
  const docs = new Map<string, Doc>();
  const docOf = (file: Json | undefined): Doc => {
    if (typeof file !== "string") throw new BadRequest("ops 里的 file 要写成文字");
    if (!docs.has(file)) docs.set(file, load(root, { file }, shown));
    return docs.get(file)!;
  };
  const added: Preview["added"] = [],
    spare: Preview["spare"] = {},
    webs = new Map<string, string>();
  let list = pagesNow(root);
  const aside = () =>
    variantFiles(root).flatMap(file => (docs.has(file) || rawIn(root, file) ? [docOf(file)] : []));
  const turn = (op: Raw): void => {
    const e = parseEdit({ ...op, rev: op.rev ?? "-", pages: list }),
      deck = docOf(DECK_FILE);
    const next = turned(list, e, deck.raw, () => namesUsed(root, bothWays(readHistory(root))));
    if (next.some(p => p.text !== undefined)) {
      const raw =
        e.op === "page-copy"
          ? unmarked(structuredClone(docOf(e.of).raw))
          : newPage(deck.raw, e.value as string | null, e.kit);
      if (SAMPLES.find(s => s.name === e.kit)?.photo) spare[PHOTO.src] = PHOTO.svg;
      docs.set(e.file, {
        ...deck,
        file: e.file,
        key: pageName(e.file),
        part: partOf(e),
        rev: "-",
        text: "",
        raw,
      });
    }
    if (e.op === "page-del" || e.op === "page-order")
      for (const [file, section] of turnsOf(list, e, next, f => docOf(f).raw))
        mark(docOf(file), section);
    list = next.map(p => p.file);
  };
  const step = (op: Json, at: number): void => {
    if (!isRaw(op)) throw new BadRequest("ops 里每一条都要是 {…}");
    if (LISTS.includes(op.op as Op)) return turn(op);
    const doc = docOf(op.file ?? home);
    const given = parseEdit({ ...op, file: doc.file, rev: doc.rev }),
      deck = docOf(DECK_FILE).raw;
    const e = withId(
      root,
      given,
      doc,
      deck,
      () => [...list.map(docOf), ...aside()].map(d => d.raw),
      () => [...docs.values()].map(d => d.raw),
    );
    if (e.op === "image" && e.data !== undefined)
      throw new BadRequest("预览里换图要写 src，先用 /api/asset 存图");
    const pages = () => [...list.map(docOf), ...aside()];
    if (SHEETS.includes(e.op)) {
      const { name, sheet } = sheetFor(doc, pages(), e);
      shiftSheet(doc, name, sheet, e.op !== "layout-del");
      return;
    }
    if (e.op === "rename") {
      const now = newName(e.value);
      if (now !== e.layout)
        renameIn([doc, ...pages()], e.layout!, now, fromFor(doc, e.layout!), true, null);
      return;
    }
    const here = { ...doc, part: partOf(e) };
    if (WEBBED.includes(e.op)) {
      const { path, after } = webCut(root, here, e, path => webs.get(path) ?? htmlAt(root, path));
      return void webs.set(path, after);
    }
    const steps = stepsFor(root, here, e, deck);
    apply(here, e.id, steps, true, lang => label(here.part, lang, e.id));
    withinReach(here, e, steps, deck);
    if (e.op === "add" || e.op === "paste")
      added.push({ at, id: e.id, ...(e.ids ? { ids: e.ids } : {}) });
  };
  const run = (ops: readonly Json[]): Preview["failed"] => {
    for (const [at, op] of ops.entries()) {
      try {
        step(op, at);
      } catch (err) {
        if (!(err instanceof Conflict || err instanceof BadRequest)) throw err;
        return { at, error: err.message };
      }
    }
    return null;
  };
  const typeIn = (texts: readonly Json[]): void => {
    for (const [at, op] of texts.entries()) {
      try {
        step(op, at);
      } catch (err) {
        if (!(err instanceof Conflict)) throw err;
      }
    }
  };
  return { docOf, docs, pages: () => list, added, spare, webs, run, typeIn };
}

function typedIn(body: Raw): Json[] {
  const texts = body.texts ?? [];
  if (!Array.isArray(texts) || !texts.every(op => isRaw(op) && op.op === "text"))
    throw new BadRequest('texts 里只能写改字：[{"op": "text", …}]');
  return texts;
}

export function preview(root: string, body: Json, shown: Shown): Preview {
  if (!isRaw(body) || typeof body.file !== "string" || !Array.isArray(body.ops))
    throw new BadRequest("要写 file 和 ops");
  const file = body.file,
    texts = typedIn(body),
    { docOf, docs, pages, added, spare, webs, run, typeIn } = desk(root, file, shown);
  const failed = run(body.ops);
  const raw = failed ? (docs.get(file)?.raw ?? {}) : structuredClone(docOf(file).raw);
  if (!failed) typeIn(texts);
  return {
    file,
    raw,
    given: new Map([...docs].map(([name, doc]) => [name, doc.raw])),
    pages: pages(),
    added,
    failed,
    spare,
    webs,
  };
}

export function storeAsset(root: string, body: Json): { src: string } {
  if (!isRaw(body) || typeof body.data !== "string")
    throw new BadRequest("要写 data：图片的 data: 网址");
  if (body.name !== undefined && typeof body.name !== "string")
    throw new BadRequest("name 要写成文字");
  return { src: storeData(root, body.data, body.name as string | undefined, body.near) };
}

function blocked(c: Change, verb: string): (lang: string) => string {
  return lang =>
    `${c.block === PAGE ? `${c.file} 的${pagePart(c.op, c.lang).name}` : label(partOf(c), lang, c.block)} 在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`;
}

function rewind(
  root: string,
  doc: Doc,
  c: Change,
  forward: boolean,
  verb: string,
  trails?: Trails,
): Step[] {
  if (c.op === "layout")
    for (const s of c.steps) layoutThere(deckRaw(root), forward ? s.new : s.old);
  return apply(doc, c.block, c.steps, forward, blocked(c, verb), trails);
}

export type Book = Map<string, Doc>;
type Rewound = {
  rev: string;
  files: string[];
  made?: string[];
  revs?: Record<string, string>;
  web?: WebState;
} & Partial<Written>;

export function bookOf(texts: ReadonlyMap<string, string>, uses: Uses): Book {
  const deck = parseRaw(texts.get(DECK_FILE)!, DECK_FILE),
    langs = Array.isArray(deck.langs)
      ? deck.langs.filter((l): l is string => typeof l === "string")
      : [];
  const pages = new Set(
      [...texts.keys()].filter(file => file !== DECK_FILE && !variantIn(file)).map(pageName),
    ),
    shadowed = (file: string) =>
      pages.has(pageOf(file)) && variantIn(file)?.n === uses(pageOf(file));
  return new Map(
    [...texts].flatMap(([file, text]) => {
      if (shadowed(file)) return [];
      const key = pageKey(file, uses),
        raw = file === DECK_FILE ? deck : variantIn(file) ? parsed(text) : parseRaw(text, file);
      return raw ? [[key, { file, key, part: partOf({ file }), rev: "", text, raw, langs }]] : [];
    }),
  );
}

export function parsed(text: string): Raw | null {
  try {
    return parseRaw(text, "");
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return null;
  }
}

export const bookNow = (root: string): Book => bookOf(sourceTexts(root), usesNow(root));
export const pageIn = (book: Book, name: string): Doc | undefined =>
  [...book.values()].find(d => d.key && !variantIn(d.file) && pageName(d.file) === name);

export const variantOf = (doc: Doc): number =>
  variantIn(doc.file)?.n ?? (doc.key === keyOf(pageOf(doc.file), 1) ? 1 : placeOfKey(doc.key)!.n);

export function reseat(book: Book, page: string, to: number): void {
  const old = pageIn(book, page)!,
    next = book.get(keyOf(page, to))!,
    moved = (doc: Doc, file: string): Doc => ({ ...doc, file, part: partOf({ file }) });
  align(old.raw, next.raw);
  const docs = [...book.values()].map(doc =>
    doc === old
      ? moved(next, old.file)
      : doc === next
        ? moved(old, variantFile(page, variantOf(old)))
        : doc,
  );
  book.clear();
  for (const doc of docs) book.set(doc.key, doc);
}

export function vary(book: Book, { page, from, to, old, new: made }: Varied, stays: boolean): void {
  const leaving = stays ? undefined : pageIn(book, page);
  if (leaving) book.delete(leaving.key);
  for (const [n, text] of Object.entries(made)) {
    const key = keyOf(page, Number(n)),
      file = book.get(key)?.file ?? variantFile(page, Number(n));
    book.set(key, {
      ...book.get("")!,
      file,
      key,
      part: partOf({ file }),
      text,
      raw: parseRaw(text, file),
    });
  }
  const seat = pageIn(book, page);
  if (seat && from !== to && variantOf(seat) !== to && book.has(keyOf(page, to)))
    reseat(book, page, to);
  for (const n of Object.keys(old))
    if (book.get(keyOf(page, Number(n))) !== pageIn(book, page))
      book.delete(keyOf(page, Number(n)));
}

export function docFor(book: Book, { page = "", block, step }: Touch): Doc | undefined {
  const doc = book.get(page);
  return block === PAGE && !step.lang && isShared(step.key)
    ? (pageIn(book, placeOfKey(page).page) ?? doc)
    : doc;
}

export const sourceFiles = (root: string): string[] => [...forgeFiles(root), ...variantFiles(root)];

export function sourceTexts(root: string): Map<string, string> {
  return new Map(sourceFiles(root).map(file => [file, textAt(join(root, file))]));
}

export function touch(
  book: Book,
  touches: readonly Touch[],
  why: (t: Touch) => string,
  trails?: Trails,
  redoing = false,
): Touch[] {
  return touches.map(t => {
    const doc = docFor(book, t);
    if (!doc) throw new Conflict(why(t));
    const [step] = apply(
      t.page === undefined ? { ...doc, part: partOf({ file: DECK_FILE, layout: t.layout }) } : doc,
      t.block,
      [structuredClone(t.step)],
      true,
      () => why(t),
      trails,
      redoing,
    );
    return { ...t, step: step! };
  });
}

function clashOf(book: Book, verb: string): (t: Touch) => string {
  return t => {
    const doc = docFor(book, t),
      { page, n } = placeOfKey(t.page ?? "");
    if (!doc) return `${absent(page, pageIn(book, page) && n)}，${verb}不了`;
    const at = { file: doc.file, layout: t.layout };
    return `${t.block === PAGE ? `${at.file} 的${t.step.key === "section" ? "节" : ` ${t.step.key}`}` : label(partOf(at), t.step.lang, t.block)} 在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`;
  };
}

type Beside = { made: ReadonlySet<string>; gone: string[]; uses: [page: string, n: number][] };
type Turn = {
  home: string;
  docs?: Doc[];
  beside?: Beside;
  exact?: (doc: Doc) => string;
  list?: readonly Placed[];
  names?: readonly string[];
  files?: Files;
  touches?: Touch[];
};

function land(
  root: string,
  shown: Shown,
  history: History,
  {
    home,
    docs = [],
    beside = { made: new Set(), gone: [], uses: [] },
    exact = d => patchForge(d.text, d.raw),
    list,
    names,
    files = [],
  }: Turn,
  known: readonly string[] | undefined,
  verb: string,
  held: Json = [],
): Rewound & { cuts: Cuts } {
  const again = (path: string) =>
    new Conflict(`${path} 在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`);
  const late = movedOn(root, files);
  if (late) throw again(late);
  const now = stateNow(root),
    made = (list ?? []).filter(p => p.text !== undefined),
    next = swapped(now, files);
  docs = [
    ...docs,
    ...aligned(root, docs, shown).filter(
      d => !files.some(f => f.path === d.file) && !beside.gone.includes(d.file),
    ),
  ];
  const raws = new Map([
    ...next.raws,
    ...docs.map(d => [d.file, d.raw] as const),
    ...made.map(p => [p.file, parseRaw(p.text!, p.file)] as const),
  ]);
  mustStand(
    now,
    { ...next, raws, pages: list?.map(p => p.file) ?? next.pages },
    known ?? [],
    verb,
    held,
  );
  const later = swapFiles(root, files);
  if (later) throw again(later);
  const texts = docs.map(exact),
    revs = Object.fromEntries(docs.map((d, k) => [d.file, store(root, d, shown, texts[k])]));
  keepIn(root, [...beside.gone, ...beside.uses.map(([page]) => recordOf(page))]);
  for (const file of beside.gone) rmSync(join(root, file));
  const records = beside.uses.map(([page, n]) => writeUse(root, page, n));
  const wrote = list
    ? putPages(root, shown, history, list, names)
    : files.some(f => isPage(f.path))
      ? repaged(root, shown, history, now.pages)
      : undefined;
  const at = (file: string) => wrote?.moves[file] ?? file,
    moved = Object.fromEntries(Object.entries(revs).map(([file, rev]) => [at(file), rev]));
  return {
    rev: moved[at(home)] ?? "",
    files: [
      ...Object.keys(moved),
      ...made.map(p => at(p.file)),
      ...beside.gone,
      ...records,
      ...files.map(f => f.path),
    ],
    revs: moved,
    cuts: docs.flatMap((d, k) => (beside.made.has(d.key) ? [] : [cutIn(d.key, d.text, texts[k]!)])),
    ...wrote,
  };
}

function settle(
  c: Change,
  forward: boolean,
  before: string[],
  { cuts, pages: after }: { cuts: Cuts; pages?: string[] },
): void {
  const patch = patchIn(c),
    lists = c.pages ?? patch?.pages,
    own = forward ? cuts : cuts.map(({ cut, ...at }) => ({ ...at, cut: turnedCut(cut) }));
  if (lists && after)
    Object.assign(lists, forward ? { before, after } : { before: after, after: before });
  if (!own.length) return;
  if (c.sheet) c.sheet.cut = own[0]!.cut;
  else (patch ?? c).cuts = own;
}

function repaged(root: string, shown: Shown, history: History, before: readonly string[]): Written {
  const pages = pagesNow(root),
    moves = movedPages(before, pages);
  refile(history, moves);
  return { pages, moves };
}

function turnBack(
  root: string,
  home: string,
  patch: Patch,
  verb: string,
  trails?: Trails,
  redoing = false,
): Turn {
  const files = patch.files ?? [];
  if (!patch.pages && !patch.touches.length && !patch.cuts.length && !patch.variants)
    return { home, files };
  const book = bookNow(root),
    why = clashOf(book, verb),
    turn =
      patch.pages &&
      turnedList(readPages(root), patch.pages, name => pageIn(book, name)!.raw, verb);
  const touches = touch(book, patch.touches, why, trails, redoing);
  const keys = new Set([
    ...patch.touches.map(t => docFor(book, t)!.key),
    ...patch.cuts.map(({ page = "" }) => {
      const name = placeOfKey(page).page;
      if (!book.has(page) && !pageIn(book, name))
        throw new Conflict(`${absent(name)}，${verb}不了`);
      return page;
    }),
  ]);
  const { moved, ...beside } = turnBeside(root, book, patch, verb),
    docs = [...new Set([...keys, ...moved])].flatMap(key => book.get(key) ?? []);
  return {
    home,
    docs,
    beside,
    exact: putBack(patch.cuts, true),
    files,
    touches,
    ...(turn ? { list: turn.list, names: turn.files } : {}),
  };
}

function turnBeside(
  root: string,
  book: Book,
  { pages, variants = [] }: Patch,
  verb: string,
): Beside & { moved: string[] } {
  const was = new Map([...book].map(([key, doc]) => [key, doc.file]));
  for (const v of variants) {
    const { page, from, to } = v,
      stays = staysOn(pages, page),
      seat = pageIn(book, page),
      use = seat && variantOf(seat);
    if (!seat && stays) throw new Conflict(`${page} 这一页已经不在了，${verb}不了`);
    if (seat && from !== to && use !== from)
      throw new Conflict(
        `${page} 这一页后来又换过方案，现在用的是方案 ${use}，${verb}不了。先换回方案 ${from}`,
      );
    if (seat && stays && from !== to && !(to in v.new) && !book.has(keyOf(page, to)))
      throw new Conflict(`${page} 的方案 ${to} 已经不在了，${verb}不了`);
    for (const n of Object.keys(v.new))
      if (book.has(keyOf(page, Number(n))) && (stays || book.get(keyOf(page, Number(n))) !== seat))
        throw new Conflict(`${page} 这一页已经有方案 ${n} 了，${verb}不了`);
    for (const [n, text] of Object.entries(v.old)) {
      const doc = book.get(keyOf(page, Number(n)));
      if (!doc) throw new Conflict(`${page} 的方案 ${n} 已经不在了，${verb}不了`);
      if (stays && Number(n) === (from === to ? use : to))
        throw new Conflict(`${page} 现在用的就是方案 ${n}，${verb}不了。先换成别的方案`);
      if (!sameVariant(doc.raw, text))
        throw new Conflict(
          `${page} 的方案 ${n} 在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`,
        );
    }
    vary(book, v, stays);
    const now = pageIn(book, page);
    for (const n of Object.keys(v.new)) {
      const { raw } = book.get(keyOf(page, Number(n)))!;
      layoutThere(book.get("")!.raw, raw.layout);
      if (now) align(now.raw, raw);
    }
  }
  const files = new Set([...book.values()].map(doc => doc.file));
  return {
    moved: [...book].flatMap(([key, doc]) => (was.get(key) === doc.file ? [] : [key])),
    made: new Set([...book.keys()].filter(key => !was.has(key))),
    gone: [...was.values()].filter(file => variantIn(file) && !files.has(file)),
    uses: variants.flatMap(({ page, from, to }): Beside["uses"] =>
      from === to ? [] : [[page, to]],
    ),
  };
}

export const SEEN = object({ id: textOrNull });
export type Seen = Shaped<typeof SEEN>;
export type Asked = {
  id: string;
  ts: string;
  by: string;
  said: string;
  page: string | null;
  patch: Patch;
  seen?: Seen;
  taken?: readonly Touch[];
};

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

function editedSince(
  root: string,
  history: History,
  by: string,
  { before, after, bodies }: NonNullable<Patch["pages"]>,
  variants: readonly Varied[],
): void {
  const had = before.map(pageName),
    here = pagesNow(root);
  for (const name of after.map(pageName).filter(n => !had.includes(n))) {
    const file = here.find(f => pageName(f) === name),
      mine = history.applied.filter(c => pageOf(c.file) === name && !(c.variants && c.by === by));
    const kept = variants.find(v => v.page === name)?.new ?? {},
      more = variantFiles(root, name).some(f => !(variantIn(f)!.n in kept));
    if (
      !file ||
      !mine.length ||
      (!more && isDeepStrictEqual(pageRaw(root, file), JSON.parse(bodies[name]!)))
    )
      continue;
    const what = [...new Set(mine.map(c => c.what ?? WHAT[c.op]))].join("、");
    throw new Conflict(
      `${by} 加的 ${name} 这一页上，有 ${mine.length} 处你存的改动（${what}），撤销会连它们一起删掉，没撤。想留着就不撤；不要了，先在改动历史里撤掉这 ${mine.length} 处，再撤这一句`,
    );
  }
}

export function undoAsk(root: string, shown: Shown, asked: Asked, who: string): Done {
  return allOrNothing(root, shown, asked.patch.files ?? [], () =>
    askTurnedBack(root, shown, asked, who),
  );
}

function variantLeft(book: Book, v: Varied): Varied[] {
  const { page, from, to } = v,
    seat = pageIn(book, page);
  if (!seat) return [];
  const use = variantOf(seat),
    now = use === from && (book.has(keyOf(page, to)) || to in v.new) ? to : use;
  const bodies = (held: Varied["old"], fits: (n: number, text: string) => boolean) =>
    Object.fromEntries(Object.entries(held).filter(([n, text]) => fits(Number(n), text)));
  const old = bodies(v.old, (n, text) => {
      const doc = book.get(keyOf(page, n));
      return doc !== undefined && n !== now && sameVariant(doc.raw, text);
    }),
    made = bodies(v.new, n => !book.has(keyOf(page, n)));
  return use !== now || Object.keys(old).length || Object.keys(made).length
    ? [{ ...v, from: use, to: now, old, new: made }]
    : [];
}

export const wholeTouch = (at: Pick<Touch, "page" | "layout">, body: Raw): Touch => ({
  ...at,
  block: PAGE,
  step: { lang: "", new: body },
});

export function loosened(book: Book, back: Patch, trails?: Trails): Patch {
  const loose = back.touches.filter(t => t.copy);
  if (!loose.length && !back.variants?.some(v => v.copy)) return back;
  const placeIn = (t: Touch) =>
    t.step.key === undefined ? placeOn(t.page, t.layout, t.block, t.step.lang, "") : t;
  const stands = (group: readonly Touch[]): boolean => {
    const doc = docFor(book, group[0]!);
    if (!doc) return false;
    const was = structuredClone(doc.raw);
    try {
      touch(book, group, () => "", trails);
      return true;
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      doc.raw = was;
      return false;
    }
  };
  const stay = new Set(
    [...Map.groupBy(loose, placeIn).values()].filter(group => !stands(group)).flat(),
  );
  const variants = back.variants?.flatMap(v => (v.copy ? variantLeft(book, v) : [v]));
  const { variants: _, ...rest } = back,
    own = new Set(back.touches.flatMap(t => (t.copy ? [] : [docFor(book, t)?.key])));
  return {
    ...rest,
    touches: back.touches.filter(t => !stay.has(t)),
    cuts: back.cuts.filter(
      ({ page = "" }) => own.has(page) || book.has(page) || pageIn(book, placeOfKey(page).page),
    ),
    ...(variants?.length ? { variants } : {}),
  };
}

type AskTurn = {
  history: History;
  here: string[];
  file: string;
  change: Change;
  back: Patch;
  turn: Turn;
};

function askTurn(
  root: string,
  { id, ts, by, said, page, patch, seen }: Asked,
  who: string,
): AskTurn {
  const history = readHistory(root);
  if (undoneAsks(history).has(id)) throw new Conflict("这一句带来的改动已经撤销过了");
  const here = pagesNow(root),
    file = here.find(f => pageName(f) === page) ?? DECK_FILE;
  const later = seen
      ? addedSince(history.applied, seen)
      : history.applied.filter(c => Date.parse(c.ts) >= Math.floor(Date.parse(ts) / 1000) * 1000),
    turns = later.filter(turnsLayout);
  const undoing = (back: Patch) =>
    today(
      {
        id: changeId(),
        ts: stamp(),
        by: who,
        op: "ai-undo",
        file,
        lang: "",
        block: PAGE,
        steps: [],
        what: recorded(SAID.undone, { name: by }),
        ask: { id, said, patch: back },
      },
      turns,
    );
  const named = (t: Touch) => !undoing({ touches: [t], cuts: [] }).lost.length;
  const { change, lost } = undoing(
    inverse({ ...patch, touches: patch.touches.filter(t => !t.copy || named(t)) }),
  );
  notStolen(root, lost, "撤销");
  if (patch.pages) editedSince(root, history, by, patch.pages, patch.variants ?? []);
  const trails = trailsIn(allToday(later).map(x => x.change))(""),
    back = loosened(bookNow(root), change.ask!.patch, trails);
  change.ask!.patch = back;
  return {
    history,
    here,
    file,
    change,
    back,
    turn: turnBack(root, file, back, "撤销", trails),
  };
}

export function askStands(root: string, asked: Asked): boolean {
  try {
    return movedOn(root, askTurn(root, asked, "").back.files ?? []) === undefined;
  } catch (e) {
    if (e instanceof DeckError) return false;
    throw e;
  }
}

function askTurnedBack(root: string, shown: Shown, asked: Asked, who: string): Done {
  const { history, here, file, change, back, turn } = askTurn(root, asked, who),
    { rev, cuts, ...wrote } = land(
      root,
      shown,
      history,
      turn,
      back.flaws,
      "撤销",
      heldBy(change, true),
    );
  back.touches = turn.touches ?? back.touches;
  settle(change, true, here, { cuts, pages: wrote.pages });
  change.file = wrote.moves?.[file] ?? file;
  history.applied.push(change);
  history.undone = [];
  writeHistory(root, history);
  return { ...done(change.file, rev, change, history), ...wrote };
}

export function recordTurn(
  root: string,
  shown: Shown,
  by: string,
  file: string,
  op: Recorded,
  what: string,
  more: Pick<Change, "restore" | "take">,
  moves: Record<string, string>,
): Done {
  const history = readHistory(root);
  refile(history, moves);
  const change: Change = {
    id: changeId(),
    ts: stamp(),
    by,
    op,
    file,
    lang: "",
    block: PAGE,
    steps: [],
    what,
    ...more,
  };
  history.applied.push(change);
  history.undone = [];
  writeHistory(root, history);
  return done(file, "", change, history);
}

function rewound(
  root: string,
  shown: Shown,
  history: History,
  c: Change,
  forward: boolean,
  trails?: Trails,
  later: readonly Change[] = [],
): Rewound {
  if (c.web) return webTurned(root, c, c.web, forward, later);
  const before = pagesNow(root),
    photo = c.pages?.photo;
  if (photo !== undefined && forward) photoBack(root, photo);
  const { cuts, ...wrote } = turnedOver(root, shown, history, c, forward, trails);
  settle(c, forward, before, { cuts, pages: wrote.pages });
  if (photo === undefined || (!forward && !photoLeft(root, history, c, photo))) return wrote;
  return { ...wrote, made: [photo] };
}

function photoLeft(root: string, history: History, c: Change, photo: string): boolean {
  const others = history.applied.filter(x => x !== c && JSON.stringify(x).includes(photo)),
    heir = others.find(x => x.op === "page-add" || x.op === "page-copy");
  if (!others.length && ![...sourceTexts(root).values()].some(text => text.includes(photo)))
    return photoGone(root, photo);
  if (heir) {
    heir.pages!.photo = photo;
    delete c.pages!.photo;
  }
  return false;
}

function sameBodies(root: string, c: Change, verb: string): void {
  const name = pageName(c.file),
    now = bodiesOf(root, name),
    then = c.pages!.variants ?? null;
  const read = (held: typeof then) =>
    held && {
      use: held.use,
      bodies: Object.fromEntries(
        Object.entries(held.bodies).map(([n, text]) => [n, parsed(text) ?? text]),
      ),
    };
  if (!isDeepStrictEqual(read(now), read(then)))
    throw new Conflict(
      `${name} 这一页的方案在这之后又改过了，${verb}不了。先把它们改回去，或者不${verb}这一条`,
    );
}

const filesOf = (c: Change): Files => [
  ...(patchIn(c)?.files ?? []),
  ...(c.pages?.photo === undefined ? [] : [{ path: c.pages.photo, old: null, new: null }]),
  ...(c.web ? [{ path: c.web.path, old: null, new: null }] : []),
];

function turnedOver(
  root: string,
  shown: Shown,
  history: History,
  c: Change,
  forward: boolean,
  trails?: Trails,
): ReturnType<typeof land> {
  const verb = forward ? "重做" : "撤销",
    patch = patchIn(c),
    exact = putBack(c.cuts ?? [], forward),
    seat = { ...c, file: seatsNow(root).of(c) },
    held = heldBy(c, forward);
  const to = (turn: Turn) => land(root, shown, history, turn, c.flaws ?? patch?.flaws, verb, held);
  if (c.rename) {
    const [was, now] = forward ? [c.rename.was, c.layout!] : [c.layout!, c.rename.was];
    return to({
      home: DECK_FILE,
      docs: renameIn(
        [load(root, { file: DECK_FILE }, shown), ...pagesOf(root, shown)],
        was,
        now,
        c.rename.from,
        forward,
        verb,
      ),
      exact,
    });
  }
  if (c.pages) {
    const {
        list,
        files: names,
        back,
      } = rewindPages(root, readPages(root), { file: c.file, pages: c.pages }, c.op, forward, verb),
      name = pageName(c.file),
      leaves = !back && c.op !== "page-order";
    if (leaves) sameBodies(root, c, verb);
    if (back) layoutThere(deckRaw(root), layoutIn(c.pages.body!));
    const marks = { touches: c.pages.marks ?? [], cuts: c.cuts ?? [] };
    const done = to({
      ...turnBack(root, c.file, forward ? marks : inverse(marks), verb, undefined, forward),
      list,
      names,
    });
    const beside = leaves
      ? dropBodies(root, name)
      : back && c.pages.variants
        ? putBodies(root, name, c.pages.variants)
        : [];
    return {
      ...done,
      files: [...done.files, ...beside],
      ...(back ? { rev: shown.keep(c.file, c.pages.body!) } : {}),
    };
  }
  if (patch) {
    const turn = turnBack(root, c.file, forward ? patch : inverse(patch), verb, trails, forward);
    if (turn.touches)
      patch.touches = forward ? turn.touches : inverse({ touches: turn.touches, cuts: [] }).touches;
    return to(turn);
  }
  if (c.variants) return { ...turnVariant(root, shown, c, forward, verb, c.flaws ?? []), cuts: [] };
  if (!existsSync(join(root, seat.file)))
    throw new Conflict(`${absent(pageOf(seat.file), variantIn(seat.file)?.n)}，${verb}不了`);
  const doc = load(root, seat, shown);
  if (c.sheet) {
    const names = layoutsIn(doc.raw),
      at = names.indexOf(c.layout!);
    if (at >= 0)
      Object.assign(c.sheet, { prev: names[at - 1] ?? null, next: names[at + 1] ?? null });
    rewindSheet(doc, pagesOf(root, shown), c, forward, verb);
    return to({ home: c.file, docs: [doc], exact: d => recut(d, c.sheet!.cut, forward) });
  }
  c.steps = rewind(root, doc, seat, forward, verb, trails);
  return to({ home: seat.file, docs: [doc], exact });
}

function replay(root: string, shown: Shown, forward: boolean): Done {
  const history = readHistory(root);
  const [from, to] = forward
    ? [history.undone, history.applied]
    : [history.applied, history.undone];
  const c = from.at(-1);
  if (!c) throw new Conflict(forward ? "没有能重做的改动" : "没有能撤销的改动");
  const trails = trailsIn(allToday(history.applied).map(x => x.change))(c.id),
    again = forward ? [c] : revivedBy(root, history.applied, history.applied.length - 1);
  return allOrNothing(root, shown, filesOf(c), () => {
    countAgain(root, again);
    const { rev, ...wrote } = rewound(root, shown, history, c, forward, trails);
    to.push(from.pop()!);
    writeHistory(root, history);
    return { ...done(c.file, rev, c, history), ...wrote };
  });
}

function notStolen(root: string, lost: readonly string[], verb: string): void {
  const name = stolen(deckRaw(root), lost);
  if (name !== undefined)
    throw new Conflict(
      `版式「${name}」在这之后又改过名或删过，${verb}不了。先撤销后面那几条，或者不${verb}这一条`,
    );
}

const cutsIn = (c: Change): Cuts =>
  c.sheet ? [{ cut: c.sheet.cut }] : ((patchIn(c) ?? c).cuts ?? []);

function recallLaid(root: string, history: History, turning: readonly Change[]): void {
  const book = bookNow(root),
    pages = new Set(turning.flatMap(cutsIn).map(({ page = "" }) => page));
  for (const at of pages) {
    let after = book.get(at)?.text ?? "";
    for (const { cut } of history.applied
      .toReversed()
      .flatMap(cutsIn)
      .filter(({ page = "" }) => page === at)) {
      const before = spliced(after, turnedCut(cut));
      if (before === null || !parsed(before)) break;
      if (!cut.laid) Object.assign(cut, cutOf(before, after));
      after = before;
    }
  }
}

const entryNamed = ({ ts, take }: Change) => `${tookIn(take!)}（${local(ts)}）`;
function notBarred(root: string, applied: readonly Change[], at: number): void {
  const bar = barTo(root, applied, at);
  if (!bar) return;
  const { why, by, after } = bar;
  throw new Conflict(
    why === "since"
      ? `退回以后又定过：${entryNamed(by!)}。先撤掉那一条，再撤这次退回`
      : why === "later"
        ? `后面又收过：${entryNamed(by!)}。先撤掉那一条，再撤这一条`
        : by
          ? `这一条不算数了，后来退回存档的时候已经退掉了。现在算数的是${after ? "后面" : "前面"}那一条：${entryNamed(by)}，要改主意就撤那一条`
          : "这一条不算数了，稿子现在的样子是后来退回存档定的。要改主意，就撤掉那次退回",
  );
}

function undoOne(root: string, shown: Shown, id: string): Done {
  const history = readHistory(root);
  const at = history.applied.findIndex(x => x.id === id);
  if (at < 0) throw new Conflict("这条改动已经不在记录里了，可能在别处撤掉了");
  notBarred(root, history.applied, at);
  const again = new Set(revivedBy(root, history.applied, at).map(({ id }) => id));
  if (at < history.applied.length - 1) recallLaid(root, history, [history.applied[at]!]);
  const trails = trailsIn(allToday(history.applied).map(x => x.change))(id),
    { change: c, lost, rest } = takeOut(history.applied, at);
  notStolen(root, lost, "撤销");
  const { rename, layout: renamed } = history.applied[at]!;
  if (rename && history.unmade)
    history.unmade = history.unmade.map(x =>
      x.id > id ? relabelled(x, name => (name === renamed ? rename.was : name)) : x,
    );
  if (isCopying(c) && rest.slice(at).some(isCopying))
    history.unmade = [...(history.unmade ?? []), structuredClone(history.applied[at]!)];
  return allOrNothing(root, shown, filesOf(c), () => {
    history.applied = rest;
    history.undone.push(c);
    countAgain(
      root,
      rest.filter(({ id }) => again.has(id)),
    );
    const { rev, ...wrote } = rewound(root, shown, history, c, false, trails, rest.slice(at));
    writeHistory(root, history);
    return { ...done(c.file, rev, c, history), ...wrote };
  });
}

function undoBatch(root: string, shown: Shown, batch: string): Undone {
  const history = readHistory(root);
  recallLaid(
    root,
    history,
    history.applied.filter(c => c.batch === batch),
  );
  const now = allToday(history.applied),
    trails = trailsIn(now.map(x => x.change)),
    deck = deckRaw(root);
  const group = now
    .flatMap(({ change, lost }) => (change.batch === batch ? [{ c: change, lost }] : []))
    .reverse();
  if (!group.length) throw new Conflict("这一批改动已经不在记录里了，可能在别处撤掉了");
  const docs: Doc[] = [],
    undone: Change[] = [],
    gone: Undone["gone"] = [],
    texts = new Map<Doc, string>(),
    seats = seatsNow(root);
  for (const file of new Set(group.map(x => x.c.file))) {
    const seat = seats.of({ file, op: "text" });
    if (!existsSync(join(root, seat))) {
      gone.push({
        page: pageOf(seat),
        ...(variantIn(seat) ? { variant: variantIn(seat)!.n } : {}),
        n: group.filter(x => x.c.file === file).length,
      });
      continue;
    }
    const doc = load(root, { file: seat }, shown);
    for (const { c } of group.filter(
      x => x.c.file === file && stolen(deck, x.lost) === undefined,
    )) {
      const tried = {
        ...doc,
        part: partOf({ ...c, file: doc.file }),
        raw: structuredClone(doc.raw),
      };
      try {
        rewind(root, tried, { ...c, file: doc.file }, false, "撤销", trails(c.id));
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        continue;
      }
      doc.raw = tried.raw;
      const sofar = { ...doc, text: texts.get(doc) ?? doc.text };
      texts.set(doc, putBack(c.cuts ?? [], false)(sofar));
      c.cuts = [cutIn(doc.key, texts.get(doc)!, sofar.text)];
      undone.push(c);
      if (!docs.includes(doc)) docs.push(doc);
    }
  }
  return allOrNothing(root, shown, [], () => {
    const { files } = land(
      root,
      shown,
      history,
      { home: "", docs, exact: d => texts.get(d)! },
      undone.flatMap(c => c.flaws ?? []),
      "撤销",
    );
    const ids = new Set(undone.map(c => c.id));
    history.applied = history.applied.filter(c => !ids.has(c.id));
    history.undone.push(...undone);
    writeHistory(root, history);
    const left = history.applied.filter(x => x.batch === batch).length;
    return { files, undone: group.length - left, left, gone };
  });
}

export function undo(root: string, shown: Shown, body: Json = null): Done | Undone {
  if (isRaw(body) && typeof body.id === "string") return undoOne(root, shown, body.id);
  if (isRaw(body) && typeof body.batch === "string") return undoBatch(root, shown, body.batch);
  return replay(root, shown, false);
}

export const redo = (root: string, shown: Shown) => replay(root, shown, true);

export function plain(v: Json | undefined): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map(plain).join("\n");
  if (!isRaw(v)) return "";
  if (Array.isArray(v.runs))
    return v.runs
      .map(r => (typeof r === "string" ? r : isRaw(r) && typeof r.text === "string" ? r.text : ""))
      .join("");
  return typeof v.text === "string" ? v.text : "";
}

export function cellsOf(table: Json | undefined): Json[][] {
  return Array.isArray(table)
    ? table.map(row =>
        Array.isArray(row) ? row : isRaw(row) && Array.isArray(row.tr) ? row.tr : [],
      )
    : [];
}

function cellChange(
  old: Json | undefined,
  now: Json | undefined,
): { at: string; old: string; new: string } {
  const [a, b] = [cellsOf(old), cellsOf(now)];
  for (const [r, row] of b.entries()) {
    for (const [c, cell] of row.entries()) {
      if (!same(a[r]?.[c], cell))
        return { at: `第 ${r + 1} 行第 ${c + 1} 格`, old: plain(a[r]?.[c]), new: plain(cell) };
    }
  }
  return { at: "", old: "", new: "" };
}

export type Listed = Where & {
  id: string;
  ts: string;
  by: string;
  op: Recorded;
  what: string;
  label: string;
  page: string;
  lang: string;
  block: string;
  batch: string | null;
  old: string;
  new: string;
  sync: string[];
  ask: string | null;
  variant: number | null;
  note: string;
};

function variantLabel({ op, variants }: Change): string {
  const { n, from, note, order } = variants!;
  return op === "variant-use"
    ? recorded(LABELS.variantUsed, { from: from!, n })
    : op === "variant-note"
      ? recorded(note ? LABELS.variantNoted : LABELS.variantUnnoted, { n, note: note ?? "" })
      : op === "variant-order"
        ? recorded(LABELS.variantMoved, { n, at: order!.indexOf(n) + 1 })
        : op === "variant-add"
          ? recorded(LABELS.variantAdded, { n, from: from! })
          : recorded(LABELS.variantDeleted, { n });
}

function tookIn({ item, how, side, by, number, title, deck }: NonNullable<Change["take"]>): string {
  const who = by || recorded(SOMEONE),
    [kind, name = ""] = /^([^/]*)(?:\/(.*))?$/s.exec(item)!.slice(1) as [string, string?];
  if (kind !== "page") {
    const known = Object.hasOwn(PARTS, kind) ? PARTS[kind as keyof typeof PARTS] : null,
      part =
        (kind === "order" ? title : undefined) ??
        (known ? recorded(known, { name: title ?? name }) : item);
    return side === "mine" ? recorded(TOOK.keptPart, { part }) : recorded(TOOK.part, { who, part });
  }
  const called = title ?? name,
    n = number ?? called;
  if (deck !== undefined) return recorded(TOOK.other, { deck, n });
  if (how === "added")
    return recorded(side === "mine" ? TOOK.declined : TOOK.added, { who, name: called });
  return side === "mine" ? recorded(TOOK.kept, { n }) : recorded(TOOK[how], { who, n });
}

function restoredTo({ ts, left }: NonNullable<Change["restore"]>): string {
  const label = recorded(LABELS.restored, { time: local(ts) });
  return left ? recorded(LABELS.stayed, { before: label, names: left.join("、") }) : label;
}

const oneLine = (name: string) => name.replace(/\s*\n\s*/g, " ");

function listed(c: Change, langs: readonly string[], applied: readonly Change[]): Listed {
  const step =
    c.steps.find(s => s.lang === c.lang && s.key !== undefined && s.key !== "row_heights") ??
    c.steps[0];
  const textual = TEXT_OPS.includes(c.op);
  const spoken =
      c.op === "notes" && step ? (notesChanged(step).map(plain) as [string, string]) : null,
    onlyMarked = spoken !== null && spoken[0] === spoken[1];
  const cell =
    textual && step?.key === "table"
      ? cellChange(step.old, step.new)
      : spoken
        ? { at: "", old: spoken[0], new: spoken[1] }
        : c.op === "web-text"
          ? { at: "", old: wordsIn(c.web!.cut.old), new: wordsIn(c.web!.cut.new) }
          : null;
  const touched = new Set(c.steps.map(s => s.lang));
  if (c.batch)
    for (const x of applied)
      if (x.batch === c.batch && x.file === c.file && x.layout === c.layout && x.block === c.block)
        touched.add(x.lang);
  const named =
    c.op === "transition"
      ? transitionName
      : (v: Json | undefined) => (typeof v === "string" ? v : recorded(NONE));
  return {
    id: c.id,
    ts: c.ts,
    by: c.by,
    op: c.op,
    what: c.what ?? WHAT[c.op],
    label: oneLine(
      c.ask
        ? recorded(LABELS.named, { name: clip(c.ask.said) })
        : c.variants
          ? variantLabel(c)
          : c.restore
            ? restoredTo(c.restore)
            : c.take
              ? tookIn(c.take)
              : c.rename
                ? recorded(LABELS.swapped, { was: c.rename.was, now: c.layout! })
                : c.sheet
                  ? c.sheet.of === undefined
                    ? recorded(LABELS.named, { name: c.layout! })
                    : recorded(LABELS.swapped, { was: c.sheet.of, now: c.layout! })
                  : c.pages
                    ? pagesLabel(c.op, c.pages)
                    : c.op === "page-hide"
                      ? recorded(LABELS.pageHidden)
                      : c.op === "page-show"
                        ? recorded(LABELS.pageShown)
                        : c.op === "page-section" &&
                            (step?.old === undefined || step.new === undefined)
                          ? step?.old === undefined
                            ? recorded(LABELS.sectionStarted, { name: plain(step?.new) })
                            : recorded(LABELS.sectionEnded, { name: plain(step.old) })
                          : c.op === "page-for"
                            ? recorded(LABELS.page)
                            : c.op === "look"
                              ? recorded(LABELS.colours)
                              : spoken
                                ? onlyMarked
                                  ? recorded(LABELS.notes, { name: clip(spoken[1]) })
                                  : ""
                                : c.block === PAGE
                                  ? recorded(LABELS.swapped, {
                                      was: named(step?.old),
                                      now: named(step?.new),
                                    })
                                  : textual || c.op === "web-text"
                                    ? ""
                                    : recorded(LABELS.blocks, {
                                        names:
                                          c.op === "paste"
                                            ? c.steps
                                                .filter(s => s.lang === c.lang)
                                                .map(wholeId)
                                                .join("、")
                                            : c.block,
                                      }),
    ),
    ...whereOf(partOf(c)),
    page: whole(c) ? recorded(PLACES.deck) : partName(partOf(c)),
    lang: c.lang,
    block: cell?.at ? `${c.block} ${cell.at}` : c.block,
    batch: c.batch ?? null,
    old: cell ? cell.old : textual ? plain(step?.old) : "",
    new: cell ? cell.new : textual ? plain(step?.new) : "",
    sync:
      textual ||
      spoken ||
      (c.op === "chart" && !same((step!.old as Raw).data, (step!.new as Raw).data))
        ? langs.filter(l => !touched.has(l))
        : [],
    ask: c.ask?.id ?? null,
    variant: c.variants?.n ?? null,
    note: c.variants?.note ?? "",
  };
}

function lostIds(root: string, all: readonly Today[], langs: string[]): Set<string> {
  const docs = new Map<string, Doc | null>();
  const out = new Set<string>(),
    here = pagesNow(root),
    seats = seatsNow(root),
    uses = usesNow(root),
    deck = deckRaw(root),
    trails = trailsIn(all.map(x => x.change)),
    changes = all.map(x => x.change),
    read = new Map<string, string | null>();
  for (const [k, { change: c, lost }] of all.entries()) {
    if (stolen(deck, lost) !== undefined) {
      out.add(c.id);
      continue;
    }
    if (c.web) {
      if (!webStands(root, c, c.web, changes.slice(k + 1), read)) out.add(c.id);
      continue;
    }
    if (c.pages) {
      try {
        rewindPages(root, here, { file: c.file, pages: c.pages }, c.op, false, "");
        if (c.op !== "page-order" && c.op !== "page-del") sameBodies(root, c, "");
        if (c.pages.marks)
          touch(bookNow(root), inverse({ touches: c.pages.marks, cuts: [] }).touches, () => "");
      } catch (e) {
        if (!(e instanceof Conflict || e instanceof BrokenFile)) throw e;
        out.add(c.id);
      }
      continue;
    }
    const patch = patchIn(c);
    if (patch) {
      try {
        const back = inverse(patch),
          late = movedOn(root, back.files ?? []);
        if (late) throw new Conflict("");
        const book = back.touches.length || back.variants ? bookNow(root) : null;
        if (book) touch(book, back.touches, () => "", trails(c.id));
        if (book) turnBeside(root, book, back, "");
      } catch (e) {
        if (!(e instanceof Conflict || e instanceof BrokenFile)) throw e;
        out.add(c.id);
      }
      continue;
    }
    if (c.variants) {
      if (stuckVariant(root, c, here)) out.add(c.id);
      continue;
    }
    const file = seats.of(c);
    if (!docs.has(file)) {
      const path = join(root, file);
      try {
        const text = existsSync(path) ? textAt(path) : null;
        docs.set(
          file,
          text === null
            ? null
            : {
                file,
                key: pageKey(file, uses),
                part: partOf({ file }),
                rev: "",
                text,
                raw: parseRaw(text, file),
                langs,
              },
        );
      } catch (e) {
        if (!(e instanceof BrokenFile)) throw e;
        docs.set(file, null);
      }
    }
    const doc = docs.get(file);
    try {
      if (!doc) throw new Conflict("");
      if (c.rename) {
        const names = layoutsIn(doc.raw);
        if (!names.includes(c.layout!) || names.includes(c.rename.was)) throw new Conflict("");
        continue;
      }
      if (c.sheet) {
        rewindSheet({ ...doc, raw: structuredClone(doc.raw) }, [], c, false, "");
        continue;
      }
      apply(
        { ...doc, part: partOf({ ...c, file }), raw: structuredClone(doc.raw) },
        c.block,
        c.steps,
        false,
        () => "",
        trails(c.id),
      );
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      out.add(c.id);
    }
  }
  return out;
}

function stuckVariant(root: string, c: Change, here: readonly string[]): boolean {
  if (!here.includes(c.file)) return true;
  const { n, from } = c.variants!,
    group = groupOf(root, c.file),
    there = (k: number) => group.all.some(v => v.n === k);
  return c.op === "variant-use"
    ? group.use !== n || !there(from!)
    : fileless(c.op)
      ? !there(n)
      : c.op === "variant-add"
        ? group.use === n || !there(n)
        : there(n);
}

function finished(root: string): string[] {
  try {
    return (reviewFile(root, "done.json") as Json[]).filter(
      (x): x is string => typeof x === "string",
    );
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return [];
  }
}

function deckTitle(root: string): string {
  const path = join(root, "deck.json");
  if (!existsSync(path)) return "";
  try {
    const title = parseRaw(textAt(path), "deck.json").title;
    if (typeof title === "string") return title;
    if (isRaw(title))
      return Object.values(title).find((t): t is string => typeof t === "string") ?? "";
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
  }
  return "";
}

function local(ts: string): string {
  const d = new Date(ts),
    p = (n: number) => String(n).padStart(2, "0");
  return Number.isNaN(d.getTime())
    ? ts
    : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function wordsOf(block: Raw): string {
  return walk([block])
    .map(b => {
      const key = textKeyOf(b);
      return key === null
        ? cellsOf(b.table)
            .map(row => row.map(plain).join(" | "))
            .join("\n")
        : plain(b[key]);
    })
    .filter(Boolean)
    .join("\n");
}

export function clip(text: string, n = 60): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n) + "…" : one;
}

function changesMd(root: string, history: History): string {
  const langs = langsOf(root),
    files = forgeFiles(root),
    layouts = layoutsIn(deckRaw(root)),
    all = allToday(history.applied),
    seats = seatsNow(root),
    applied = all.map(x => ({ ...x.change, file: seats.of(x.change) })),
    lost = lostIds(root, all, langs),
    seen = new Set(finished(root));
  const todo = applied.filter(c => !seen.has(c.id)).map(c => ({ c, l: listed(c, langs, applied) }));
  const sync = todo.filter(x => x.l.sync.length && !lost.has(x.c.id));
  const rest = todo.filter(x => !sync.includes(x)).slice(-20);
  const lines = (items: typeof todo) => {
    const out: string[] = [];
    const key = (c: Change) => JSON.stringify(whole(c) ? [] : [c.file, c.layout ?? null]);
    const known = [
      JSON.stringify([]),
      JSON.stringify([DECK_FILE, null]),
      ...layouts.map(name => JSON.stringify([DECK_FILE, name])),
      ...files.filter(f => f !== DECK_FILE).map(f => JSON.stringify([f, null])),
    ];
    const order = [...known, ...new Set(items.map(x => key(x.c)).filter(k => !known.includes(k)))];
    const head = (c: Change) => {
      const part = partOf(c);
      if (whole(c)) return "### 整份稿子";
      if (part.kind === "master") return `### 母版（${DECK_FILE}）`;
      if (part.kind === "layout")
        return layouts.includes(part.name)
          ? `### 版式 ${oneLine(part.name)}（${DECK_FILE}）`
          : `### 现在稿子里没有的版式 ${oneLine(part.name)}（${DECK_FILE}）`;
      return files.includes(c.file)
        ? `### 第 ${files.indexOf(c.file)} 页 ${pageName(c.file)}（${c.file}）`
        : variantIn(c.file) && existsSync(join(root, c.file))
          ? `### ${partName(part)}（${c.file}）`
          : `### 现在稿子里没有的页面（${c.file}）`;
    };
    for (const k of order) {
      const mine = items.filter(x => key(x.c) === k);
      if (!mine.length) continue;
      out.push(head(mine[0]!.c), "");
      for (const { c, l } of mine) {
        const wait = lost.has(c.id)
          ? "这一块后来又改过，以文件里现在的为准，"
          : l.sync.length
            ? `待同步：${l.sync.join("、")}，`
            : "";
        const did = l.label
          ? ` ${l.label}`
          : `${c.op !== "notes" ? ` 块 ${l.block}` : c.batch ? " 讲稿" : ""}「${clip(l.old) || "（空）"}」→「${clip(l.new) || "（空）"}」`;
        out.push(
          `- [${l.what}]${c.lang ? ` ${c.lang}` : ""}${did}（${wait}编号 ${c.id}${c.by ? `，${c.by} 改` : ""}，${local(c.ts)}）`,
        );
      }
      out.push("");
    }
    return out;
  };
  const title = deckTitle(root);
  const out = [
    `# 页面上的改动${title ? `：${title}` : ""}`,
    "",
    "在页面上直接改的地方，已经写进 forge 文件了，不用再改一遍。「块」后面是块的 id。",
    "",
  ];
  if (sync.length)
    out.push(
      "## 待同步",
      "",
      '这些地方只改了一种语言。把别的语言跟着改好，再把编号写进 review/done.json（如 ["c1a2b3"]）。',
      "",
      ...lines(sync),
    );
  if (rest.length)
    out.push(
      "## 别的改动",
      "",
      "只是告诉你改过什么，不用处理。最多列最近 20 条。",
      "",
      ...lines(rest),
    );
  if (!todo.length) out.push("（没有要看的改动）");
  return out.join("\n").replace(/\n+$/, "") + "\n";
}

export function listing(root: string): {
  changes: Listed[];
  said: Record<string, Record<number, Said>>;
  done: string[];
  gone: string[];
} {
  const history = readHistory(root),
    langs = langsOf(root);
  if ((history.applied.length || history.undone.length) && !linkedOut(root, NOTES))
    write(join(root, NOTES), changesMd(root, history));
  const all = allToday(history.applied),
    seats = seatsNow(root),
    applied = all.map(x => ({ ...x.change, file: seats.of(x.change) }));
  return {
    changes: applied.map(c => listed(c, langs, applied)),
    said: saidIn(applied),
    done: finished(root),
    gone: [...lostIds(root, all, langs)],
  };
}

function swapRuns(runs: Json[], find: string, to: string): Json[] {
  const texts = runs.map(r =>
    typeof r === "string"
      ? r
      : isRaw(r) && r.field === undefined && typeof r.text === "string"
        ? r.text
        : null,
  );
  const sizes = texts.map(t => (t === null ? 1 : t.length));
  const starts = sizes.map((_, k) => sizes.slice(0, k).reduce((a, b) => a + b, 0));
  const joined = texts.map(t => t ?? "\u0000").join("");
  const owner = (pos: number) => starts.findIndex((at, k) => pos >= at && pos < at + sizes[k]!);
  const out = [...texts];
  const hits: number[] = [];
  for (let k = joined.indexOf(find); k >= 0; k = joined.indexOf(find, k + find.length))
    hits.push(k);
  for (const s of hits.reverse()) {
    const e = s + find.length,
      i = owner(s),
      j = owner(e - 1);
    if (i === j) out[i] = out[i]!.slice(0, s - starts[i]!) + to + out[i]!.slice(e - starts[i]!);
    else {
      out[i] = out[i]!.slice(0, s - starts[i]!) + to;
      for (let k = i + 1; k < j; k++) out[k] = "";
      out[j] = out[j]!.slice(e - starts[j]!);
    }
  }
  const kept = runs.flatMap((r, k) =>
    out[k] === texts[k]
      ? [r]
      : out[k] === ""
        ? []
        : [typeof r === "string" ? out[k]! : { ...(r as Raw), text: out[k]! }],
  );
  return kept.length ? kept : [{ text: "" }];
}

function swapText(v: Json | undefined, find: string, to: string): Json | undefined {
  if (typeof v === "string") return v.split(find).join(to);
  if (Array.isArray(v)) return v.map(x => swapText(x, find, to)!);
  if (!isRaw(v)) return v;
  if (Array.isArray(v.runs)) return { ...v, runs: swapRuns(v.runs, find, to) };
  return typeof v.text === "string" ? { ...v, text: v.text.split(find).join(to) } : v;
}

export function walk(list: Raw[] | null): Raw[] {
  return (list ?? []).flatMap(b =>
    isRaw(b) ? [b, ...(Array.isArray(b.group) ? walk(b.group as Raw[]) : [])] : [],
  );
}

export function textKeyOf(block: Raw): string | null {
  if ("tbox" in block) return "tbox";
  if ("preset" in block) return "text" in block ? "text" : null;
  return SHAPES.find(k => k in block) ?? null;
}

type Hit = Where & {
  page: string;
  lang: string;
  id: string;
  cell: string;
  note: number | null;
  old: string;
  new: string;
};
type Found = Omit<Hit, "cell"> & { cell: Cell | null; value: Json };
type Swap = {
  op: "text" | "notes";
  part: Part;
  lang: string;
  id: string;
  spots: { cell: Cell | null; note: number | null; old: Json; now: Json }[];
  steps: Step[];
};

function noteSwaps({ raw, part }: Doc, lang: string, find: string, to: string): Swap[] {
  const was = notesIn(raw, lang),
    now = was.map(note => swapText(note, find, to) as Raw),
    left = now.filter(note => plain(note).trim());
  const spots = was.flatMap((old, note) =>
    same(old, now[note]) ? [] : [{ cell: null, note, old, now: now[note]! }],
  );
  return spots.length
    ? [
        {
          op: "notes",
          part,
          lang,
          id: PAGE,
          spots,
          steps: [turnStep(lang, raw[lang] as Raw, "notes", left.length ? left : undefined)],
        },
      ]
    : [];
}

function swapsIn(doc: Doc, langs: readonly string[], find: string, to: string): Swap[] {
  const parts: Part[] =
    doc.file === DECK_FILE
      ? [{ kind: "master" }, ...layoutsIn(doc.raw).map((name): Part => ({ kind: "layout", name }))]
      : [doc.part];
  return parts.flatMap(part =>
    langs.flatMap(lang => [
      ...walk(blocksOf(doc.raw, part, lang)).flatMap((block): Swap[] => {
        const spots: Swap["spots"] = [],
          steps: Step[] = [];
        const swap = (cell: Cell | null, old: Json): Json => {
          const now = swapText(old, find, to)!;
          if (!same(now, old)) spots.push({ cell, note: null, old, now });
          return now;
        };
        const key = textKeyOf(block);
        if (key !== null) steps.push(keyStep(lang, block, key, swap(null, block[key]!)));
        if (Array.isArray(block.table)) {
          const table = block.table.map((row, r) => {
            const cells = (list: readonly Json[]) => list.map((cell, c) => swap([r, c], cell));
            return Array.isArray(row)
              ? cells(row)
              : isRaw(row) && Array.isArray(row.tr)
                ? { ...row, tr: cells(row.tr) }
                : row;
          });
          steps.push(keyStep(lang, block, "table", table));
        }
        return spots.length
          ? [
              {
                op: "text",
                part,
                lang,
                id: block.id as string,
                spots,
                steps: steps.filter(s => !same(s.old, s.new)),
              },
            ]
          : [];
      }),
      ...(part.kind === "page" ? noteSwaps(doc, lang, find, to) : []),
    ]),
  );
}

function asked(
  root: string,
  body: Raw,
): { find: string; to: string; langs: string[]; batch: string; what: string } {
  const { find, to = "" } = body;
  if (typeof find !== "string" || !find) throw new Conflict("要查找的字是空的");
  if (typeof to !== "string") throw new BadRequest("to 要写成文字");
  if (to && !to.trim()) throw new Conflict("替换成的字里只有空白");
  const all = langsOf(root),
    wanted = Array.isArray(body.langs) && body.langs.length ? body.langs : all;
  return {
    find,
    to,
    langs: all.filter(l => wanted.includes(l)),
    batch: "b" + Date.now().toString(36),
    what: recorded(to ? SAID.replaced : SAID.erased, { name: find, to }),
  };
}

const hitsOf = ({ part, lang, id, spots }: Swap): Found[] =>
  spots.map(({ cell, note, old, now }) => ({
    ...whereOf(part),
    page: partName(part),
    lang,
    id,
    cell,
    note,
    old: plain(old),
    new: plain(now),
    value: now,
  }));

export function findAll(
  root: string,
  body: Json,
  shown: Shown,
): { hits: Found[]; batch: string; what: string } {
  if (!isRaw(body)) throw new BadRequest("要的是一个 JSON 对象");
  const { find, to, langs, batch, what } = asked(root, body),
    ops = body.ops ?? [],
    texts = typedIn(body);
  if (!Array.isArray(ops)) throw new BadRequest("ops 要写成列表 […]");
  const { docOf, pages, run, typeIn } = desk(root, undefined, shown),
    failed = run(ops);
  if (failed) throw new Conflict(failed.error);
  typeIn(texts);
  const here = new Set(pages().map(pageName)),
    aside =
      body.variants === true
        ? variantFiles(root).filter(
            file => here.has(variantIn(file)!.page) && rawIn(root, file) !== null,
          )
        : [];
  return {
    hits: [DECK_FILE, ...pages(), ...aside].flatMap(file =>
      swapsIn(docOf(file), langs, find, to).flatMap(hitsOf),
    ),
    batch,
    what,
  };
}

export function replaceAll(
  root: string,
  body: Json,
  shown: Shown,
): { hits: Hit[]; batch: string | null; files: string[] } {
  if (!isRaw(body)) throw new BadRequest("要的是一个 JSON 对象");
  const { find, to, langs, batch, what } = asked(root, body),
    { by = "" } = body;
  if (typeof by !== "string") throw new BadRequest("by 要写成文字");
  const swap = () =>
    swapAll(
      root,
      { find, to, langs, batch, what, by },
      body.write === true ? readHistory(root) : null,
      shown,
    );
  return body.write === true ? allOrNothing(root, shown, [], swap) : swap();
}

function swapAll(
  root: string,
  { find, to, langs, batch, what, by }: ReturnType<typeof asked> & { by: string },
  history: History | null,
  shown: Shown,
): ReturnType<typeof replaceAll> {
  const hits: Hit[] = [],
    made: Change[] = [],
    files: string[] = [],
    seats = seatsNow(root);
  for (const file of forgeFiles(root)) {
    const doc = load(root, { file }, shown),
      swaps = swapsIn(doc, langs, find, to);
    hits.push(
      ...swaps.flatMap(hitsOf).map(({ value: _, cell, ...hit }) => ({
        ...hit,
        cell: cell ? `第 ${cell[0] + 1} 行第 ${cell[1] + 1} 格` : "",
      })),
    );
    if (!history || !swaps.length) continue;
    const changes = swaps.map(({ op, part, lang, id, steps }): Change => ({
      id: changeId(),
      ts: stamp(),
      by,
      op,
      ...whereOf(part),
      file: seats.held(file, op),
      lang,
      block: id,
      steps,
      batch,
      what,
    }));
    let text = doc.text;
    for (const c of changes) {
      const was = text;
      const part = partOf({ ...c, file });
      apply({ ...doc, part }, c.block, c.steps, true, lang => label(part, lang, c.block));
      text = patchForge(was, doc.raw);
      c.cuts = [cutIn(doc.key, was, text)];
    }
    store(root, doc, shown, text);
    made.push(...changes);
    files.push(file);
  }
  if (!history || !made.length) return { hits, batch: null, files };
  history.applied.push(...made);
  history.undone = [];
  writeHistory(root, history);
  return { hits, batch, files };
}
