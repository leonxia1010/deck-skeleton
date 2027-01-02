import { DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { DECK_FILE, type Json, parseRaw, type Raw } from "./deck.ts";
import { blockIn, type Book, bookNow, CLASH, docFor, mergeKey, partOf } from "./book.ts";
import type { Asked } from "./edit.ts";
import { clip, plain, textKeyOf, wordsOf } from "./listing.ts";
import { layoutMap } from "./layouts.ts";
import { type Frame, frameOf } from "./frame.ts";
import { addedSince, bornAt, type Change, type History, readHistory } from "./history.ts";
import { holds } from "./holds.ts";
import { pagesNow } from "./pages.ts";
import { type Origin, piecesFor, slotsOf } from "./paste.ts";
import { PAGE, type Patch, type Step, type Touch, wholeTouch } from "./patch.ts";
import { isRaw, same } from "./shape.ts";
import { isShared, keyInHistory, keyOf, pageOf, placeOfKey } from "./variants.ts";
import { walk } from "./walk.ts";

type Layer = { page?: string | undefined; layout?: string | undefined };
export type Spot = Layer & { block: string; lang?: string };
type Link = { from: Spot; to: Spot; made: Raw };
export type Now = { book: Book; pages: readonly string[] };

const PLACED = new Set(["id", "bbox"]);

const sameLayer = (a: Layer, b: Layer) => a.page === b.page && a.layout === b.layout;
const bare = (id: string) => id.replace(/_\d+$/, "");

const sidesIn = (body: Raw): [string, Raw[]][] =>
  Object.entries(body).flatMap(([lang, side]): [string, Raw[]][] => {
    const list = isRaw(side) ? side.blocks : side;
    return Array.isArray(list) ? [[lang, walk(list as Raw[])]] : [];
  });

function layerLinks(from: Layer, to: Layer, made: Raw, was = (id: string) => id): Link[] {
  return [
    { from: { ...from, block: PAGE }, to: { ...to, block: PAGE }, made },
    ...sidesIn(made).flatMap(([lang, blocks]) =>
      blocks.flatMap(block =>
        typeof block.id === "string"
          ? [
              {
                from: { ...from, block: was(block.id), lang },
                to: { ...to, block: block.id, lang },
                made: block,
              },
            ]
          : [],
      ),
    ),
  ];
}

function pastedLinks({ file, layout, steps, copied }: Change): Link[] {
  const { value, ids } = copied!,
    page = (at: string) => (at === DECK_FILE ? undefined : keyInHistory(at)),
    made = steps.flatMap(({ lang, new: block }) =>
      walk([block as Raw]).map(one => ({ lang, block: one })),
    );
  return [...slotsOf(value)].flatMap(([slot, id], k) => {
    const [at, ...inside] = JSON.parse(slot) as [number, ...(number | string)[]],
      from = value.of?.[at],
      was = inside.length ? id : from?.id;
    if (!from || was === undefined) return [];
    return made
      .filter(({ block }) => block.id === ids[k])
      .map(({ lang, block }) => ({
        from: {
          page: page(from.file),
          layout: from.layout,
          block: was,
          lang: value.blocks[lang]?.[at]
            ? lang
            : Object.keys(value.blocks).find(other => value.blocks[other]![at])!,
        },
        to: { page: page(file), layout, block: ids[k]!, lang },
        made: block,
      }));
  });
}

function linksOf(c: Change): Link[] {
  const { pages, sheet, variants } = c;
  if (pages?.of !== undefined) {
    const { of, body, variants: asides } = pages,
      held: Record<string, string> = { ...asides?.bodies, [asides?.use ?? 1]: body! };
    return Object.entries(held).flatMap(([n, text]) =>
      layerLinks(
        { page: keyOf(of, Number(n)) },
        { page: keyOf(pageName(c.file), Number(n)) },
        parseRaw(text, c.file),
      ),
    );
  }
  if (c.op === "variant-add")
    return layerLinks(
      { page: keyOf(pageOf(c.file), variants!.from ?? 1) },
      { page: keyOf(pageOf(c.file), variants!.n) },
      parseRaw(variants!.body!, c.file),
    );
  if (sheet?.of !== undefined)
    return layerLinks({ layout: sheet.of }, { layout: c.layout }, sheet.body, bare);
  return c.copied ? pastedLinks(c) : [];
}

function touchesSpot(t: Touch, spot: Spot): boolean {
  const { key, lang, new: made } = t.step;
  if (t.block === PAGE && key !== undefined)
    return (
      spot.block === PAGE &&
      (isShared(key) && !lang
        ? placeOfKey(t.page ?? "").page === placeOfKey(spot.page ?? "").page
        : sameLayer(t, spot))
    );
  if (!sameLayer(t, spot)) return false;
  if (t.block === PAGE) return true;
  if (spot.lang !== undefined && spot.lang !== lang) return false;
  return (
    t.block === spot.block ||
    (key === undefined && isRaw(made) && walk([made]).some(b => b.id === spot.block))
  );
}

function blockHolds(wrote: Raw, now: Raw): boolean {
  const said = wordsOf(wrote);
  return said
    ? holds("", undefined, said, wordsOf(now))
    : Object.keys(wrote).some(
        key => !PLACED.has(key) && holds(key, undefined, wrote[key], now[key]),
      );
}

function layerHolds(wrote: Raw, now: Raw): boolean {
  const here = new Map(sidesIn(now)),
    sides = sidesIn(wrote),
    root = (id: Json | undefined) => String(id).replace(/(_\d+)+$/, "");
  const notes = (body: Raw, lang: string) => (isRaw(body[lang]) ? body[lang].notes : undefined);
  return (
    sides.every(([, blocks]) => !blocks.length) ||
    sides.some(
      ([lang, blocks]) =>
        holds("notes", undefined, notes(wrote, lang), notes(now, lang)) ||
        blocks.some(block =>
          here.get(lang)?.some(b => root(b.id) === root(block.id) && blockHolds(block, b)),
        ),
    )
  );
}

function stillIn({ block, step }: Touch, now: Raw): boolean {
  const { key, lang, old, new: wrote } = step;
  if (key === undefined)
    return isRaw(wrote) && (block === PAGE ? layerHolds(wrote, now) : blockHolds(wrote, now));
  const node = block === PAGE && lang ? now[lang] : now;
  return isRaw(node) && holds(key, old, wrote, node[key]);
}

function pieceAt(t: Touch, { block, lang }: Spot): Json | undefined {
  if (t.block === block || !isRaw(t.step.new)) return t.step.new;
  const inside =
    t.block === PAGE ? (new Map(sidesIn(t.step.new)).get(lang ?? "") ?? []) : walk([t.step.new]);
  return inside.find(b => b.id === block);
}

function tops(links: readonly Link[]): Link[] {
  const inner = new Set(links.flatMap(({ made }) => walk([made]).slice(1)));
  return links.filter(({ made }) => !inner.has(made));
}

export function copiedOver(held: readonly Touch[], c: Change): Touch[] {
  const links = linksOf(c);
  return held.flatMap(t => {
    const near = links.filter(({ from }) => touchesSpot(t, from)),
      exact = near.filter(({ from }) => from.block === t.block),
      shared = t.block === PAGE && isShared(t.step.key);
    return (exact.length ? exact : tops(near)).flatMap(({ from, to, made }): Touch[] => {
      const home = shared ? placeOfKey(to.page ?? "").page : to.page;
      if (shared && home === placeOfKey(from.page ?? "").page) return [];
      const one: Touch = {
        ...(home === undefined ? {} : { page: home }),
        ...(to.layout === undefined ? {} : { layout: to.layout }),
        block: to.block,
        step:
          t.step.key === undefined
            ? { lang: to.lang ?? "", new: pieceAt(t, from)! }
            : { ...t.step, lang: to.lang ?? t.step.lang },
        copy: true,
      };
      return stillIn(one, made) ? [one] : [];
    });
  });
}

export function renamed(one: Touch, was: string, now: string): Touch {
  if (one.layout === was) return { ...one, layout: now };
  if (one.block !== PAGE || one.step.key !== "layout") return one;
  const { old, new: made, ...rest } = one.step,
    called = (name: Json) => (name === was ? now : name);
  return {
    ...one,
    step: {
      ...rest,
      ...(old === undefined ? {} : { old: called(old) }),
      ...(made === undefined ? {} : { new: called(made) }),
    },
  };
}

function followed(held: readonly Touch[], changes: readonly Change[]): Touch[] {
  let now = [...held];
  for (const c of changes) {
    if (c.rename) now = now.map(t => renamed(t, c.rename!.was, c.layout!));
    else if (c.op === "layout-del") now = now.filter(t => t.layout !== c.layout);
    else now.push(...copiedOver(now, c));
  }
  return now;
}

export function wroteIn({ touches, pages, variants = [] }: Patch): Touch[] {
  const had = pages?.before.map(pageName);
  const mark = (t: Touch, copy: true | undefined): Touch => (copy ? { ...t, copy } : t);
  return [
    ...touches.flatMap((t): Touch[] => {
      const { key, lang, old, new: made } = t.step;
      if (key === "layouts" && t.block === PAGE && isRaw(made))
        return Object.entries(made).flatMap(([layout, body]) =>
          isRaw(body) && !(isRaw(old) && layout in old) ? [wholeTouch({ layout }, body)] : [],
        );
      if (key !== undefined) return [t];
      if (!isRaw(made)) return [];
      const was = touches.find(
        other =>
          other.step.key === undefined &&
          other.step.new === undefined &&
          other.block === t.block &&
          other.step.lang === lang &&
          sameLayer(other, t),
      )?.step.old;
      return isRaw(was)
        ? Object.keys(made).map(k => ({
            ...t,
            step: { lang, key: k, ...(was[k] === undefined ? {} : { old: was[k] }), new: made[k]! },
          }))
        : [t];
    }),
    ...(pages?.after ?? [])
      .map(pageName)
      .filter(page => !had!.includes(page))
      .map(page => wholeTouch({ page }, parseRaw(pages!.bodies[page]!, page))),
    ...variants.flatMap(({ page, new: made, copy }) =>
      Object.entries(made).map(([n, text]) =>
        mark(wholeTouch({ page: keyOf(page, Number(n)) }, parseRaw(text, page)), copy),
      ),
    ),
  ];
}

export function woven(changes: readonly Change[], unmade: readonly Change[] = []): Change[] {
  const all = [...changes];
  for (const c of unmade) {
    const at = all.findIndex(x => x.id > c.id);
    all.splice(at < 0 ? all.length : at, 0, c);
  }
  return all;
}

export function copiesOf(wrote: readonly Touch[], changes: readonly Change[]): Touch[] {
  const start = changes.reduceRight(
    (held, c) => (c.rename ? held.map(t => renamed(t, c.layout!, c.rename!.was)) : held),
    wrote,
  );
  return followed(start, changes).filter(t => t.copy);
}

export function rootsIn(changes: readonly Change[]): (spot: Spot) => Spot {
  const back = changes.toReversed().map(({ rename, ...c }) => ({
    rename: rename && { was: rename.was, now: c.layout },
    links: rename ? [] : linksOf(c),
  }));
  return spot => {
    let at = spot;
    for (const { rename, links } of back) {
      if (rename && at.layout === rename.now) at = { ...at, layout: rename.was };
      const here = links.filter(({ to }) => sameLayer(to, at)),
        link =
          here.find(
            ({ to }) => to.block === at.block && (to.lang === undefined || to.lang === at.lang),
          ) ?? here.find(({ to }) => to.block === PAGE);
      if (!link) continue;
      const { page, layout, block, lang } = link.from;
      at =
        link.to.block === at.block
          ? { page, layout, block, ...((lang ?? at.lang) ? { lang: lang ?? at.lang! } : {}) }
          : { ...at, page, layout, block: layout === undefined ? at.block : bare(at.block) };
    }
    return at;
  };
}

export function wroteAt(
  wrote: readonly Touch[],
  spot: Spot,
  { key, new: made }: Touch["step"],
): "same" | "other" | "none" {
  const here = wrote.filter(
    t =>
      touchesSpot(t, spot) && (t.step.key === undefined || key === undefined || t.step.key === key),
  );
  if (!here.length) return "none";
  return here.some(
    ({ step }) =>
      step.key === undefined || key === undefined || holds(step.key, step.old, step.new, made),
  )
    ? "same"
    : "other";
}

function placeNamed(t: Touch, { book, pages }: Now): { at: string; block?: Raw } | null {
  const doc = docFor(book, t);
  if (!doc) return null;
  const { page, n } = placeOfKey(t.page ?? ""),
    { key, new: made } = t.step,
    layer = t.layout === undefined ? doc.raw : layoutMap(book.get("")!)[t.layout];
  if (!isRaw(layer)) return null;
  const at =
    t.layout !== undefined
      ? `版式「${t.layout}」`
      : t.page === undefined
        ? "母版"
        : `第 ${pages.indexOf(page) + 1} 页 ${page}${n === 1 ? "" : ` 的方案 ${n}`}`;
  if (t.block === PAGE) {
    if (!stillIn(t, layer)) return null;
    const setting =
      key === "layout" ? "版式" : isRaw(made) && "notes" in made ? "讲稿" : "页面设置";
    return { at: key === undefined ? at : `${at} 的${setting}` };
  }
  const block = blockIn(
    { ...doc, part: partOf({ file: doc.file, ...(t.layout ? { layout: t.layout } : {}) }) },
    t.step.lang,
    t.block,
  );
  return block && stillIn(t, block) ? { at: `${at} 的块 ${t.block}`, block } : null;
}

export const lookNow = (root: string): Now => ({
  book: bookNow(root),
  pages: pagesNow(root).map(pageName),
});

export function staysOf(
  root: string,
  { by, patch, seen, taken = [] }: Asked,
  history: () => History = () => readHistory(root),
  now: () => Now = () => lookNow(root),
): string | undefined {
  if (!seen) return undefined;
  try {
    const { applied, unmade } = history(),
      held = followed(
        [...wroteIn(patch), ...taken.map((t): Touch => ({ ...t, copy: true }))],
        woven(addedSince(applied, seen), unmade),
      ).filter(t => t.copy);
    if (!held.length) return undefined;
    const here = now(),
      named = new Map<string, string>();
    for (const { at, block } of held.flatMap(t => placeNamed(t, here) ?? [])) {
      const key = block && textKeyOf(block),
        words = key ? clip(plain(block[key])) : "";
      if (!named.has(at)) named.set(at, words ? `「${words}」` : "");
    }
    return named.size
      ? `撤销没动你复制出来的 ${named.size} 处，里面还有 ${by} 改的：${[...named].map(([at, words]) => at + words).join("、")}`
      : undefined;
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return undefined;
  }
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
