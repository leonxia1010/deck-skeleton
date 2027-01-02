import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Conflict, DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { movedOn } from "./archive.ts";
import { pagePart } from "./block-steps.ts";
import {
  apply,
  type Book,
  bookNow,
  deckRaw,
  type Doc,
  docFor,
  label,
  layoutsIn,
  layoutThere,
  load,
  pageIn,
  pageRaw,
  pagesOf,
  partOf,
  placeOn,
  putBack,
  recut,
  seatsNow,
  type Shown,
  sourceTexts,
  type Trails,
  trailsIn,
  variantOf,
} from "./book.ts";
import { DECK_FILE, type Json } from "./deck.ts";
import {
  addedSince,
  type Change,
  heldBy,
  type History,
  isCopying,
  patchIn,
  readHistory,
  relabelled,
  type Seen,
  undoneAsks,
  WHAT,
} from "./history.ts";
import { renameIn } from "./layouts.ts";
import { local, tookIn } from "./listing.ts";
import { layoutIn, pagesNow, photoBack, photoGone, readPages, rewindPages } from "./pages.ts";
import {
  cutIn,
  cutOf,
  type Cuts,
  type Files,
  inverse,
  PAGE,
  type Patch,
  spliced,
  type Step,
  type Touch,
  turned as turnedCut,
  type Varied,
} from "./patch.ts";
import { recorded, SAID } from "./recorded.ts";
import { barTo, countAgain, revivedBy } from "./recount.ts";
import { isRaw, rawIn } from "./shape.ts";
import {
  allOrNothing,
  type Done,
  done,
  entry,
  record,
  type Undone,
  writeHistory,
} from "./store.ts";
import {
  allToday,
  land,
  rewindSheet,
  type Rewound,
  sameBodies,
  sameVariant,
  settle,
  stolen,
  takeOut,
  today,
  touch,
  type Turn,
  turnBack,
  turnsLayout,
} from "./turn.ts";
import { turnVariant } from "./variant-edit.ts";
import {
  absent,
  changedSince,
  dropBodies,
  keyOf,
  pageOf,
  placeOfKey,
  putBodies,
  variantFiles,
  variantIn,
} from "./variants.ts";
import { webTurned } from "./web-edit.ts";

function blocked(c: Change, verb: string): (lang: string) => string {
  return lang =>
    changedSince(
      `${c.block === PAGE ? `${c.file} 的${pagePart(c.op, c.lang).name}` : label(partOf(c), lang, c.block)} `,
      verb,
    );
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
      entry(
        who,
        "ai-undo",
        { file },
        { what: recorded(SAID.undone, { name: by }), ask: { id, said, patch: back } },
      ),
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
  record(root, history, change);
  return { ...done(change.file, rev, change, history), ...wrote };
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

function replay(
  root: string,
  shown: Shown,
  history: History,
  c: Change | undefined,
  forward: boolean,
): Done {
  const [from, to] = forward
    ? [history.undone, history.applied]
    : [history.applied, history.undone];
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
      if (before === null || !rawIn(before)) break;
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

function undoOne(root: string, shown: Shown, history: History, one: Change | undefined): Done {
  if (!one) throw new Conflict("这条改动已经不在记录里了，可能在别处撤掉了");
  const { id } = one,
    at = history.applied.indexOf(one);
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

function undoBatch(root: string, shown: Shown, history: History, batch: string): Undone {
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

type Meant =
  | { way: "one" | "last"; change: Change | undefined }
  | { way: "batch"; batch: string; change?: undefined };

export function undoMeans({ applied }: History, body: Json): Meant {
  if (isRaw(body) && typeof body.id === "string")
    return { way: "one", change: applied.find(c => c.id === body.id) };
  if (isRaw(body) && typeof body.batch === "string") return { way: "batch", batch: body.batch };
  return { way: "last", change: applied.at(-1) };
}

export const redoMeans = ({ undone }: History): Change | undefined => undone.at(-1);

export function undo(root: string, shown: Shown, body: Json = null): Done | Undone {
  const history = readHistory(root),
    meant = undoMeans(history, body);
  if (meant.way === "batch") return undoBatch(root, shown, history, meant.batch);
  if (meant.way === "one") return undoOne(root, shown, history, meant.change);
  return replay(root, shown, history, meant.change, false);
}

export function redo(root: string, shown: Shown): Done {
  const history = readHistory(root);
  return replay(root, shown, history, redoMeans(history), true);
}
