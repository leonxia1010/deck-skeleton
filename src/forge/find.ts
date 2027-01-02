import { BadRequest, Conflict } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { type Cell, notesIn } from "./block-steps.ts";
import {
  blocksOf,
  type Doc,
  langsOf,
  layoutsIn,
  type Part,
  partName,
  rawAt,
  type Shown,
  type Where,
  whereOf,
} from "./book.ts";
import { DECK_FILE, type Json, type Raw } from "./deck.ts";
import { desk, typedIn } from "./edit.ts";
import { plain, textKeyOf } from "./listing.ts";
import { PAGE } from "./patch.ts";
import { recorded, SAID } from "./recorded.ts";
import { isRaw, same } from "./shape.ts";
import { variantFiles, variantIn } from "./variants.ts";
import { walk } from "./walk.ts";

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

type Found = Where & {
  page: string;
  lang: string;
  id: string;
  cell: Cell | null;
  note: number | null;
  old: string;
  new: string;
  value: Json;
};

function swapsIn(doc: Doc, langs: readonly string[], find: string, to: string): Found[] {
  const parts: Part[] =
    doc.file === DECK_FILE
      ? [{ kind: "master" }, ...layoutsIn(doc.raw).map((name): Part => ({ kind: "layout", name }))]
      : [doc.part];
  return parts.flatMap(part =>
    langs.flatMap(lang => {
      const swap = (id: string, cell: Cell | null, note: number | null, old: Json): Found[] => {
        const value = swapText(old, find, to)!;
        return same(value, old)
          ? []
          : [
              {
                ...whereOf(part),
                page: partName(part),
                lang,
                id,
                cell,
                note,
                old: plain(old),
                new: plain(value),
                value,
              },
            ];
      };
      return [
        ...walk(blocksOf(doc.raw, part, lang)).flatMap(block => {
          const id = block.id as string,
            key = textKeyOf(block),
            rows = Array.isArray(block.table) ? block.table : [];
          return [
            ...(key === null ? [] : swap(id, null, null, block[key]!)),
            ...rows.flatMap((row, r) => {
              const cells = Array.isArray(row)
                ? row
                : isRaw(row) && Array.isArray(row.tr)
                  ? row.tr
                  : [];
              return cells.flatMap((cell, c) => swap(id, [r, c], null, cell));
            }),
          ];
        }),
        ...(part.kind === "page"
          ? notesIn(doc.raw, lang).flatMap((note, k) => swap(PAGE, null, k, note))
          : []),
      ];
    }),
  );
}

export function asked(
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
            file => here.has(variantIn(file)!.page) && rawAt(root, file) !== null,
          )
        : [];
  return {
    hits: [DECK_FILE, ...pages(), ...aside].flatMap(file => swapsIn(docOf(file), langs, find, to)),
    batch,
    what,
  };
}
