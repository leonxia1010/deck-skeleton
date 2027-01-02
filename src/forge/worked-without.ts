import { Conflict } from "../deck/error.ts";
import { type Carried, copied, type Deck, type Lent, quiet, tried } from "./worked-book.ts";
import type { Json, Raw } from "./deck.ts";
import type { Book, Doc } from "./book.ts";
import { touch } from "./turn.ts";
import { PAGE, type Touch } from "./patch.ts";
import { placeOfKey } from "./variants.ts";
import { walk } from "./walk.ts";

export type Effect = {
  ts: number;
  lists: boolean;
  run: (deck: Deck, forward: boolean, alone: Book) => boolean | void;
  force?: (deck: Deck) => void;
  firm?: true;
  over?: (lent: Lent) => boolean;
  lend?: (was: Deck, now: Deck) => Carried;
};

export function meets(a: Touch, b: Touch): boolean {
  return (
    a.page === b.page &&
    a.layout === b.layout &&
    a.block === b.block &&
    a.step.lang === b.step.lang &&
    (a.step.key === b.step.key || a.step.key === undefined || b.step.key === undefined)
  );
}

function idsOn({ block, step }: Touch): Set<Json | undefined> {
  const held = [step.old, step.new].flatMap(v =>
    step.key === undefined || step.key === "group" ? (v ?? []) : [],
  ) as Raw[];
  return new Set([block, ...walk(held).map(b => b.id)]);
}

export const isDoc = (lent: Lent): lent is Doc => "raw" in lent;

export function near(lent: Lent, t: Touch): boolean {
  if (isDoc(lent)) return lent.key === t.page;
  if (t.block === PAGE)
    return (
      lent.block === PAGE && placeOfKey(lent.page ?? "").page === placeOfKey(t.page ?? "").page
    );
  return (
    lent.page === t.page &&
    lent.layout === t.layout &&
    lent.step.lang === t.step.lang &&
    !idsOn(lent).isDisjointFrom(idsOn(t))
  );
}

export function asShown(book: Book, lent: readonly Lent[]): void {
  for (const one of lent) {
    if (isDoc(one)) book.set(one.key, { ...one, raw: structuredClone(one.raw) });
    else tried(book, next => touch(next, [one], quiet));
  }
}

export function claimed<T>(
  lent: readonly Lent[],
  over: Effect["over"],
  run: (taken: readonly Lent[]) => T | null,
): T | null {
  let taken = over ? lent.filter(over) : [],
    made = taken.length ? run(taken) : null;
  for (const t of made ? taken : []) {
    const fewer = taken.filter(other => other !== t),
      next = run(fewer);
    if (next) [taken, made] = [fewer, next];
  }
  return made;
}

const again = ({ book, ...deck }: Deck): Deck => ({ ...deck, book: copied(book) });

export function byItself(alone: Deck, { run, force, firm }: Effect): Deck {
  return (
    (firm ? null : tried(again(alone), deck => run(deck, true, alone.book))) ??
    tried(again(alone), deck => force?.(deck)) ??
    alone
  );
}

export function without(
  effects: readonly Effect[],
  first: Deck,
  last: Deck,
): { before: Deck; after: Deck; alone: Deck } {
  let [before, after, alone] = [first, last, first];
  const late: Effect[] = [];
  for (const effect of effects) {
    let rest: boolean | void = true;
    const run = (taken: readonly Lent[]) =>
      tried<Deck>(
        {
          ...again(before),
          lent: before.lent.filter(t => !taken.includes(t)),
          taken: [...before.taken, ...taken],
        },
        deck => {
          asShown(deck.book, taken);
          rest = effect.run(deck, true, alone.book);
        },
      );
    const clean = run([]),
      next = clean ?? claimed(before.lent, effect.over, run);
    if (next && effect.lend) Object.assign(next, effect.lend(before, next));
    alone = before === alone && clean && !rest ? clean : byItself(alone, effect);
    before = next ?? before;
    if (rest) late.unshift(effect);
  }
  const stuck: Effect[] = [];
  for (const effect of late) {
    const next = tried(again(after), deck => effect.run(deck, false, alone.book));
    if (next) after = next;
    else if (effect.force) stuck.push(effect);
  }
  return stuck.length
    ? without(
        effects.map(effect => (stuck.includes(effect) ? pressed(effect) : effect)),
        first,
        last,
      )
    : { before, after, alone };
}

function pressed({ force, firm: _, ...effect }: Effect): Effect {
  return {
    ...effect,
    run: (deck, forward) => {
      if (!forward) throw new Conflict("");
      force!(deck);
    },
  };
}
