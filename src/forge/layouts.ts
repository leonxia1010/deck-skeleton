import { Conflict } from "../deck/error.ts";
import { type Doc, layoutsIn, partName, putAfter } from "./book.ts";
import { DECK_FILE, type Json, type Raw } from "./deck.ts";
import type { Sheet } from "./history.ts";
import { isRaw, same } from "./shape.ts";
import { variantIn } from "./variants.ts";
import { walk } from "./walk.ts";

export function layoutMap(deck: Doc): Raw {
  return isRaw(deck.raw.layouts) ? deck.raw.layouts : {};
}

export function layoutHere(deck: Doc, name: string, verb: string | null): Raw {
  const names = layoutsIn(deck.raw);
  if (!names.includes(name))
    throw new Conflict(
      `${DECK_FILE} 里没有叫「${name}」的版式了，${verb ? `${verb}不了` : "等页面换上新内容再改"}。有的是：${names.join("、") || "（空）"}`,
    );
  return layoutMap(deck)[name] as Raw;
}

export function nameFree(deck: Doc, name: string, verb: string | null): void {
  if (layoutsIn(deck.raw).includes(name))
    throw new Conflict(
      `已经有叫「${name}」的版式了，${verb ? `${verb}不了。先把那个版式改个名` : "换一个名字"}`,
    );
}

export function unused(docs: readonly Doc[], name: string, verb: string): void {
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

export function idsIn(layer: Json | undefined): string[] {
  return isRaw(layer)
    ? Object.values(layer).flatMap(list =>
        Array.isArray(list)
          ? walk(list as Raw[]).flatMap(b => (typeof b.id === "string" ? [b.id] : []))
          : [],
      )
    : [];
}

export function idsFree(deck: Doc, name: string, body: Raw, verb: string): void {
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

export function renewed(body: Raw, taken: Set<string>, made = new Map<string, string>()): Raw {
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

export function shiftSheet(
  deck: Doc,
  name: string,
  sheet: Omit<Sheet, "cut">,
  present: boolean,
): void {
  if (present) putSheet(deck, name, sheet);
  else pullSheet(deck, name, sheet.first === true);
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
