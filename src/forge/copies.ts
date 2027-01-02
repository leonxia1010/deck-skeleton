import { DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { DECK_FILE, type Json, type Raw } from "./deck.ts";
import {
  addedSince,
  type Asked,
  blockIn,
  type Book,
  bookNow,
  type Change,
  clip,
  docFor,
  type History,
  layoutMap,
  parseRaw,
  partOf,
  plain,
  readHistory,
  textKeyOf,
  wholeTouch,
  wordsOf,
} from "./edit.ts";
import { holds } from "./holds.ts";
import { pagesNow } from "./pages.ts";
import { slotsOf } from "./paste.ts";
import { PAGE, type Patch, type Touch } from "./patch.ts";
import { raw } from "./shape.ts";
import { isShared, keyInHistory, keyOf, pageOf, placeOfKey } from "./variants.ts";
import { walk } from "./walk.ts";

type Layer = { page?: string | undefined; layout?: string | undefined };
export type Spot = Layer & { block: string; lang?: string };
type Link = { from: Spot; to: Spot; made: Raw };
export type Now = { book: Book; pages: readonly string[] };

const PLACED = new Set(["id", "bbox"]);

const isRaw = (v: Json | undefined): v is Raw => raw.fits(v);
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
