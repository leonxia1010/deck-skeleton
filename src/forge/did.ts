import { isDeepStrictEqual } from "node:util";
import { pageName } from "../deck/names.ts";
import { SHAPES } from "../pptx/shape-kinds.ts";
import type { Json } from "./deck.ts";
import { PAGE, type Patch, staysOn, type Touch, type Turned, type Varied } from "./patch.ts";
import { raw } from "./shape.ts";
import { placeOfKey } from "./variants.ts";
import { cellsOf, plain, wordsOf } from "./listing.ts";

export type Did = {
  page: string | null;
  variant?: number;
  layout: string | null;
  lang: string;
  block: string;
  cell: [number, number] | null;
  kind:
    | "text"
    | "move"
    | "size"
    | "style"
    | "order"
    | "add"
    | "delete"
    | "notes"
    | "layout"
    | "setting"
    | "page-add"
    | "page-del"
    | "page-order"
    | "variant";
  what: string;
  keys: string[];
  old: string;
  new: string;
};

const sizeOf = (v: Json | undefined) => (Array.isArray(v) ? v.slice(2) : []);
const wholeWords = (v: Json | undefined) => (raw.fits(v) ? wordsOf(v) : "");
const samePlace = (a: Touch, b: Touch) =>
  a.page === b.page && a.layout === b.layout && a.block === b.block && a.step.lang === b.step.lang;

function didTo(t: Touch, all: readonly Touch[]): Did[] {
  const { key, old, new: now, lang } = t.step;
  const one = (kind: Did["kind"], what: string, more: Partial<Did> = {}): Did => ({
    page: t.page ?? null,
    layout: t.layout ?? null,
    lang,
    block: t.block,
    cell: null,
    kind,
    what,
    keys: key === undefined ? [] : [key],
    old: "",
    new: "",
    ...more,
  });
  if (t.block === PAGE) {
    if (key === "layout") return [one("layout", "换版式", { old: plain(old), new: plain(now) })];
    if (t.page === undefined || !raw.fits(old) || !raw.fits(now))
      return [
        one("setting", t.page === undefined ? "改全稿设置" : "改页面设置", {
          old: plain(old),
          new: plain(now),
        }),
      ];
    return [...new Set([...Object.keys(old), ...Object.keys(now)])].map(k =>
      one(k === "notes" ? "notes" : "setting", k === "notes" ? "改讲稿" : "改页面设置", {
        lang: key!,
        keys: [k],
        old: plain(old[k]),
        new: plain(now[k]),
      }),
    );
  }
  if (key === undefined) {
    if (!all.some(x => x !== t && x.step.key === undefined && samePlace(x, t)))
      return [
        now === undefined
          ? one("delete", "删掉", { old: wholeWords(old) })
          : one("add", "加上", { new: wholeWords(now) }),
      ];
    return now === undefined ? [] : [one("order", "调前后")];
  }
  if (key === "table") {
    const [a, b] = [cellsOf(old), cellsOf(now)];
    if (a.length !== b.length || a.some((row, r) => row.length !== b[r]!.length))
      return [
        one("text", "改表格", {
          old: wholeWords({ table: old ?? [] }),
          new: wholeWords({ table: now ?? [] }),
        }),
      ];
    return a.flatMap((row, r) =>
      row.flatMap((cell, c) =>
        isDeepStrictEqual(cell, b[r]![c])
          ? []
          : [one("text", "改字", { cell: [r, c], old: plain(cell), new: plain(b[r]![c]) })],
      ),
    );
  }
  if (key === "bbox")
    return [
      isDeepStrictEqual(sizeOf(old), sizeOf(now)) ? one("move", "挪位置") : one("size", "改大小"),
    ];
  if (["tbox", "text", ...SHAPES].some(k => k === key) && plain(old) !== plain(now))
    return [one("text", "改字", { old: plain(old), new: plain(now) })];
  return [one("style", "改样式")];
}

function pagesDid({ before, after }: Turned): Did[] {
  const [was, now] = [before.map(pageName), after.map(pageName)];
  const one = (page: string | null, kind: Did["kind"], what: string): Did => ({
    page,
    layout: null,
    lang: "",
    block: PAGE,
    cell: null,
    kind,
    what,
    keys: [],
    old: "",
    new: "",
  });
  const made = now.filter(n => !was.includes(n)),
    gone = was.filter(n => !now.includes(n));
  const turned = !isDeepStrictEqual(
    was.filter(n => !gone.includes(n)),
    now.filter(n => !made.includes(n)),
  );
  return [
    ...made.map(n => one(n, "page-add", "加了一页")),
    ...gone.map(n => one(n, "page-del", "删了一页")),
    ...(turned ? [one(null, "page-order", "调了页的顺序")] : []),
  ];
}

function variantsDid({ page, from, to, old, new: made }: Varied, pages: Turned | undefined): Did[] {
  const one = (what: string): Did => ({
    page,
    layout: null,
    lang: "",
    block: PAGE,
    cell: null,
    kind: "variant",
    what,
    keys: [],
    old: "",
    new: "",
  });
  return [
    ...Object.keys(made).map(n => one(`加了方案 ${n}`)),
    ...(staysOn(pages, page) && from !== to ? [one(`换成用方案 ${to}`)] : []),
    ...Object.keys(old).map(n => one(`删了方案 ${n}`)),
  ];
}

export function didIn(patch: Patch): Did[] {
  const out: Did[] = [];
  for (const did of [
    ...patch.touches.flatMap(t => didTo(t, patch.touches)),
    ...(patch.pages ? pagesDid(patch.pages) : []),
  ]) {
    const styled =
      did.kind === "style" &&
      out.find(
        d =>
          d.kind === "style" &&
          d.page === did.page &&
          d.layout === did.layout &&
          d.block === did.block &&
          d.lang === did.lang,
      );
    if (styled) styled.keys.push(...did.keys);
    else out.push(did);
  }
  const named = out.map(did => {
    if (did.page === null) return did;
    const { page, n } = placeOfKey(did.page);
    return n === 1 ? did : { ...did, page, variant: n };
  });
  return [...named, ...(patch.variants ?? []).flatMap(v => variantsDid(v, patch.pages))];
}
