import { existsSync } from "node:fs";
import { join } from "node:path";
import { linkedOut } from "../deck/assets.ts";
import { changesText } from "../deck/changes.ts";
import { BrokenFile, Conflict } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { textAt } from "../deck/read.ts";
import { reviewFile, write } from "../deck/store.ts";
import { SHAPES } from "../pptx/shape-kinds.ts";
import { movedOn } from "./archive.ts";
import {
  apply,
  bookNow,
  deckRaw,
  type Doc,
  forgeFiles,
  langsOf,
  layoutsIn,
  pageKey,
  partName,
  partOf,
  seatsNow,
  trailsIn,
  type Where,
  whereOf,
} from "./book.ts";
import { CONFIG_FILE, DECK_FILE, type Json, parseRaw, type Raw } from "./deck.ts";
import {
  type Change,
  type History,
  patchIn,
  readHistory,
  type Recorded,
  type Said,
  saidIn,
  TEXT_OPS,
  WHAT,
  whole,
  wholeId,
} from "./history.ts";
import { fileless } from "./lineup.ts";
import { pagesLabel, pagesNow, rewindPages } from "./pages.ts";
import { inverse, PAGE, type Step } from "./patch.ts";
import { LABELS, NONE, PARTS, PLACES, recorded, SOMEONE, TAKEN as TOOK } from "./recorded.ts";
import { isRaw, same } from "./shape.ts";
import { transitionName } from "./transition.ts";
import {
  allToday,
  rewindSheet,
  sameBodies,
  stolen,
  type Today,
  touch,
  turnBeside,
  webStands,
} from "./turn.ts";
import { groupOf, usesNow, variantIn } from "./variants.ts";
import { walk } from "./walk.ts";
import { wordsIn } from "./webtext.ts";

export const NOTES = join("review", "changes.md");

export const takesTold = (root: string): Pick<ReturnType<typeof listing>, "said"> => ({
  said: saidIn(readHistory(root).applied),
});

export function notesChanged(s: Step): [Raw[], Raw[]] {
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

type Listed = Where & {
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

export function tookIn({
  item,
  how,
  side,
  by,
  number,
  title,
  deck,
}: NonNullable<Change["take"]>): string {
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
  const path = join(root, CONFIG_FILE);
  if (!existsSync(path)) return "";
  try {
    const title = parseRaw(textAt(path), CONFIG_FILE).title;
    if (typeof title === "string") return title;
    if (isRaw(title))
      return Object.values(title).find((t): t is string => typeof t === "string") ?? "";
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
  }
  return "";
}

export function local(ts: string): string {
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

export function reckoned(root: string, history: History) {
  const langs = langsOf(root),
    all = allToday(history.applied),
    seats = seatsNow(root);
  return {
    langs,
    applied: all.map(x => ({ ...x.change, file: seats.of(x.change) })),
    lost: lostIds(root, all, langs),
    done: finished(root),
  };
}

export function changesMd(
  root: string,
  { langs, applied, lost, done }: ReturnType<typeof reckoned>,
): string {
  const files = forgeFiles(root),
    layouts = layoutsIn(deckRaw(root)),
    seen = new Set(done);
  const todo = applied.filter(c => !seen.has(c.id)).map(c => ({ c, l: listed(c, langs, applied) }));
  const sync = todo.filter(x => x.l.sync.length && !lost.has(x.c.id));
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
  return changesText({
    title: title ? `：${title}` : "",
    intro: "在页面上直接改的地方，已经写进 forge 文件了，不用再改一遍。「块」后面是块的 id。",
    example: "c1a2b3",
    todo,
    sync,
    lines,
  });
}

export function listing(root: string): {
  changes: Listed[];
  said: Record<string, Record<number, Said>>;
  done: string[];
  gone: string[];
} {
  const history = readHistory(root),
    now = reckoned(root, history),
    { langs, applied, lost, done } = now;
  if ((history.applied.length || history.undone.length) && !linkedOut(root, NOTES))
    write(join(root, NOTES), changesMd(root, now));
  return {
    changes: applied.map(c => listed(c, langs, applied)),
    said: saidIn(applied),
    done,
    gone: [...lost],
  };
}

export function textKeyOf(block: Raw): string | null {
  if ("tbox" in block) return "tbox";
  if ("preset" in block) return "text" in block ? "text" : null;
  return SHAPES.find(k => k in block) ?? null;
}
