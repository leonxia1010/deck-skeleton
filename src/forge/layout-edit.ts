import { BadRequest, Conflict } from "../deck/error.ts";
import type { Edit } from "./block-steps.ts";
import { blocksOf, type Doc, layoutsIn, pagesOf, type Shown, store } from "./book.ts";
import { DECK_FILE, type Json } from "./deck.ts";
import { patchForge } from "./format.ts";
import type { History, Sheet } from "./history.ts";
import {
  idsIn,
  layoutHere,
  layoutMap,
  nameFree,
  renameIn,
  renewed,
  shiftSheet,
  unused,
} from "./layouts.ts";
import { cutIn, cutOf } from "./patch.ts";
import { isRaw, same } from "./shape.ts";
import { type Done, done, entry, remember } from "./store.ts";

export function newName(v: Json | undefined): string {
  if (typeof v !== "string") throw new BadRequest("value 要写版式的新名字");
  if (!v.trim()) throw new Conflict("版式的新名字是空的，写一个名字");
  return v.trim();
}

export function fromFor(deck: Doc, was: string): Json | undefined {
  const layer = isRaw(deck.raw.layouts) ? deck.raw.layouts[was] : undefined;
  return isRaw(layer) && layer.from === undefined && deck.raw.imported !== undefined
    ? was
    : undefined;
}

export function sheetFor(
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

export function sheetEdit(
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
  const change = entry(
    e.by,
    e.op,
    { file: DECK_FILE, layout: name },
    { sheet: { ...sheet, cut: cutOf(doc.text, text) } },
  );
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

export function renameEdit(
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
  const change = entry(
    e.by,
    "rename",
    { file: DECK_FILE, layout: now },
    { cuts, rename: { was, ...(from === undefined ? {} : { from }) } },
  );
  remember(root, flaws, history, change, null);
  return { ...done(e.file, rev, change, history), files: [...stored.keys()], revs };
}
