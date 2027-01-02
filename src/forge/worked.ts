import { pageName } from "../deck/names.ts";
import { textsIn } from "./archive.ts";
import { bookFrom, type Carried, copied, type Lent, patched, textsOf } from "./worked-book.ts";
import { changedIn, differenceOf, resettled, variedIn } from "./difference.ts";
import { asShown, byItself, type Effect, meets, near, without } from "./worked-without.ts";
import { asTouch, byUser, type Snapshot } from "./worked-by-user.ts";
import { copiesOf, rootsIn, woven, wroteAt, wroteIn } from "./copies.ts";
import { CONFIG_FILE } from "./deck.ts";
import { type Book, pageIn } from "./book.ts";
import {
  addedSince,
  bornAt,
  type Change,
  HISTORY,
  historyIn,
  lastIn,
  type Seen,
} from "./history.ts";
import { cutIn, inverse, PAGE, type Patch, type Touch } from "./patch.ts";
import type { Texts } from "./paths.ts";
import { loosened } from "./undo.ts";
import { pageOf, placeOfKey } from "./variants.ts";

export type Finished = { ts: string; patch: Patch; own?: readonly string[]; seen?: Seen };
export type Kept = { ts: string; applied: Change[] };
export type Records = {
  of: (snapshot: string) => Kept | undefined;
  beside: (moment: number) => (Kept | undefined)[];
};

const JUST_AFTER = 0.5;
const NOTHING: Carried = { lent: [], taken: [] };

export function worked(
  root: string,
  before: Texts,
  now: Texts,
  since: string,
  finished: readonly Finished[],
  busy: ReadonlySet<string>,
  by: string,
  kept: Records,
): {
  patch: Patch;
  own: string[];
  seen: Seen;
  taken: Touch[];
  left: string[];
} {
  const first = bookFrom(before),
    last = bookFrom(now),
    [then, history] = [historyIn(before[HISTORY]), historyIn(now[HISTORY])];
  const earlier = new Set(then.applied.map(c => c.id)),
    others = finished.flatMap(f => f.own ?? []);
  const ownIn = (applied: readonly Change[]) =>
      applied
        .filter(
          c =>
            c.variants &&
            c.by === by &&
            !earlier.has(c.id) &&
            !others.includes(c.id) &&
            !busy.has(pageName(c.file)),
        )
        .map(c => c.id),
    own = ownIn(history.applied);
  const done = finished.map((f): Effect => ({
    ts: Date.parse(f.ts),
    lists: f.patch.pages !== undefined,
    run: ({ book }, forward) => patched(book, forward ? f.patch : inverse(f.patch)),
    force: ({ book }) => {
      const touches = f.patch.touches.map(t => ({ ...t, copy: true as const }));
      patched(book, loosened(copied(book), { ...f.patch, touches }));
    },
  }));
  const snapshots = new Map<string, Snapshot>();
  const moments = new Map<string, Book>();
  const aloneAt = (moment: number, applied: readonly Change[]): Book | undefined => {
    if (moment < Date.parse(since)) return undefined;
    const [last = { ts: since, applied: then.applied }, next] = kept.beside(moment),
      known = new Set(last.applied.map(c => c.id));
    const fresh = new Map(
      [...applied, ...(next?.applied ?? [])]
        .filter(c => !known.has(c.id) && bornAt(c) >= Date.parse(last.ts))
        .map(c => [c.id, c]),
    );
    const made = [
        ...last.applied,
        ...[...fresh.values()].sort((a, b) => bornAt(a) - bornAt(b)),
      ].filter(c => bornAt(c) < moment),
      key = JSON.stringify([made.map(c => [c.id, c.ts]), done.filter(e => e.ts <= moment).length]);
    if (!moments.has(key))
      moments.set(
        key,
        upTo(made, moment).reduce(byItself, { book: first, texts: before, ...NOTHING }).book,
      );
    return moments.get(key)!;
  };
  const upTo = (applied: Change[], end = Infinity): Effect[] => {
    const later = finished.flatMap(f =>
      f.seen
        ? [{ ts: Date.parse(f.ts), ids: new Set(addedSince(applied, f.seen).map(c => c.id)) }]
        : [],
    );
    const at = (c: Change) =>
      Math.max(
        Date.parse(c.ts),
        ...later.flatMap(({ ts, ids }) => (ids.has(c.id) ? [ts + JUST_AFTER] : [])),
      );
    return [
      ...byUser(
        root,
        then,
        { applied },
        Date.parse(since),
        at,
        new Set([...ownIn(applied), ...others]),
        snapshotOf,
        moment => aloneAt(moment, applied),
      ),
      ...done.filter(e => e.ts <= end),
    ].sort((a, b) => a.ts - b.ts);
  };
  const snapshotOf = (id: string): Snapshot => {
    const known = snapshots.get(id);
    if (known) return known;
    const real = textsIn(root, id),
      record = kept.of(id),
      made = {
        real,
        ...(record ? unworked(real, record) : { texts: real, theirs: [], ...NOTHING }),
      };
    snapshots.set(id, made);
    return made;
  };
  const unworked = (texts: Texts, { ts, applied }: Kept): Omit<Snapshot, "real"> => {
    const real = bookFrom(texts),
      {
        before: under,
        after: made,
        alone,
      } = without(
        upTo(applied, Date.parse(ts)),
        { book: first, texts: before, ...NOTHING },
        { book: real, texts, ...NOTHING },
      );
    const places = [...under.book].flatMap(([key, doc]) => {
      const [after, own] = [made.book.get(key), alone.book.get(key)],
        wrote = after && own ? changedIn(doc, own) : [];
      return wrote.length
        ? changedIn(doc, after!).filter(t => wrote.some(other => meets(other, t)))
        : [];
    });
    return {
      covered: { places, under: under.book, made: made.book },
      texts: textsOf(alone),
      lent: under.lent,
      taken: under.taken,
      theirs: [...alone.book].flatMap(([key, doc]) =>
        real.has(key) ? changedIn(doc, real.get(key)!) : [],
      ),
    };
  };
  const effects = upTo(history.applied);
  const {
    before: { book: was, texts: old, lent, taken },
    after: { book: is, texts: made },
  } = without(
    effects,
    { book: first, texts: before, ...NOTHING },
    { book: last, texts: now, ...NOTHING },
  );
  const { variants, strays } = variedIn(
    { book: was, disk: bookFrom(old), texts: old },
    { book: is, disk: bookFrom(made), texts: made },
    busy,
  );
  const reseated = variants
    .flatMap(({ page }) => [[pageIn(was, page), pageIn(is, page)]])
    .flatMap(([a, b]) => (a && b ? resettled(a, b) : []));
  const users = history.applied.filter(
    c => !earlier.has(c.id) && !own.includes(c.id) && !others.includes(c.id),
  );
  const { pages, touches: turned } = differenceOf(
    was,
    is,
    first,
    effects.some(e => e.lists),
  );
  const echoed = echoesIn(was, is, lent),
    pagesOf = (list: readonly Change[], op?: Change["op"]) =>
      new Set(list.flatMap(c => (op && c.op !== op ? [] : [pageOf(c.file)]))),
    twins = pagesOf(users, "page-copy").difference(
      pagesOf(history.applied.filter(c => own.includes(c.id))),
    );
  const making = woven(users, history.unmade),
    rootOf = rootsIn(making),
    written = finished.flatMap(f => wroteIn(f.patch)),
    inWork = (spot: { page?: string }) => busy.has(placeOfKey(spot.page ?? "").page);
  const varied = variants.flatMap(v =>
      !twins.has(v.page)
        ? [v]
        : inWork(rootOf({ page: v.page, block: PAGE }))
          ? []
          : [{ ...v, copy: true as const }],
    ),
    found = turned.flatMap(t =>
      echoed(t)
        ? [{ ...t, copy: true as const }]
        : busy.has(pageOf(is.get(t.page ?? "")!.file))
          ? []
          : [t],
    ),
    beside = { cuts: [], ...(pages ? { pages } : {}) },
    wrote = wroteIn({
      ...beside,
      touches: [...found, ...reseated],
      variants: varied,
    }).filter(t => !t.copy);
  const mine = ({ page, layout, block, step }: Touch): boolean => {
    const root = rootOf({ page, layout, block, lang: step.lang }),
      own = wroteAt(wrote, root, step);
    if (own === "same") return true;
    const theirs = wroteAt(written, root, step);
    return !inWork(root) && theirs !== "same" && (own === "other" || theirs === "none");
  };
  const touches: Touch[] = [...found.filter(t => !t.copy || mine(t)), ...reseated],
    names = new Set(touches.flatMap(t => (inWork(t) ? [] : [t.page])));
  const cuts = [...names].flatMap((page = "") => {
    const [a, b] = [first.get(page), last.get(page)];
    return a && b ? [cutIn(page, a.text, b.text)] : [];
  });
  return {
    patch: { ...beside, touches, cuts, ...(varied.length ? { variants: varied } : {}) },
    own,
    seen: lastIn(history),
    taken: [
      ...taken.map(asTouch).filter(mine),
      ...copiesOf(wrote, making).filter(t => !touches.some(other => other.copy && meets(other, t))),
    ],
    left: [...(old[CONFIG_FILE] === made[CONFIG_FILE] ? [] : [CONFIG_FILE]), ...strays],
  };
}

function echoesIn(was: Book, is: Book, lent: readonly Lent[]): (t: Touch) => boolean {
  if (!lent.length) return () => false;
  const shown = copied(was),
    rest = new Map<string, Touch[]>();
  asShown(shown, lent);
  const restOn = (key: string) => {
    const [a, b] = [shown.get(key), is.get(key)];
    if (!rest.has(key)) rest.set(key, a && b ? changedIn(a, b) : []);
    return rest.get(key)!;
  };
  return t =>
    lent.some(one => near(one, t)) && !restOn(t.page ?? "").some(other => meets(other, t));
}
