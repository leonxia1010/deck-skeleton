import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";

type Reply = { status: number; body: Record<string, any> };
export type Door = {
  dir: string;
  call: (method: string, path: string, body?: unknown) => Promise<Reply>;
  post: (path: string, body?: unknown) => Promise<Reply>;
};
type Block = Record<string, any>;
type Ask = Record<string, unknown> & { file: string };
type Place = { at: { file: string; layout?: string }; blocks: (lang: string) => Block[] };
type Group = { use: number; all: { n: number; file: string }[] };
type Now = {
  raws: Record<string, Record<string, any>>;
  revs: Record<string, string>;
  pages: string[];
  variants: Record<string, Group>;
  archived: boolean;
  changes: { id: string; op: string; file: string }[];
  looks: string[];
  samples: string[];
  turn: number;
};
type Make = (step: Step, now: Now) => Ask;

const DECK = "deck.forge";
const GONE = "pages/99-gone.forge";
const WORDED = [
  "tbox",
  "rect",
  "circle",
  "ellipse",
  "trapezoid",
  "chevron",
  "home_plate",
  "arrow",
  "arc",
  "barc",
  "pie",
];
const DRAWN = [...WORDED, "line", "table", "image", "preset"];
const CHARTS = ["bar", "line", "pie", "doughnut"];
const PAINTS = ["#accent1", "#accent2", "#bg2", "#C04020", null];
const READERS = [null, ["internal"], ["external"], ["nobody"]];
const STYLES: [key: string, values: unknown[], on: (block: Block) => boolean][] = [
  ["font_size", [10, 14, 18.5, 40], b => textKey(b) !== undefined || "table" in b],
  ["alignment", ["left", "center", "right"], b => textKey(b) !== undefined || "table" in b],
  ["line_spacing", [1, 1.5, "20pt"], b => textKey(b) !== undefined || "table" in b],
  ["corner_radius", [0, 6, 12], b => "rect" in b || "image" in b],
  ["opacity", [1, 0.5, 0], b => textKey(b) !== undefined || "image" in b],
  ["stroke", PAINTS, b => textKey(b) !== undefined || "line" in b],
  ["line_width", [0.5, 2, 6], b => textKey(b) !== undefined || "line" in b],
  ["dash", ["dashed", "dotted", "solid"], b => textKey(b) !== undefined || "line" in b],
];

const pick = <T>(list: readonly T[], n: number): T => list[n % list.length]!;
const either = <T>(list: readonly T[], fits: (item: T) => boolean): T[] => {
  const some = list.filter(fits);
  return some.length ? some : [...list];
};
const textKey = (block: Block): string | undefined =>
  "preset" in block ? "text" : WORDED.find(key => key in block);
const parasIn = (block: Block): unknown[] => {
  const said = block[textKey(block) ?? ""] ?? "";
  return Array.isArray(said) ? said : typeof said === "string" ? said.split("\n") : [said];
};
const cellsIn = (row: any): unknown[] => (Array.isArray(row) ? row : row.tr);
const langsIn = (now: Now): string[] => now.raws[DECK]!.langs;
const layoutsIn = (now: Now): string[] => Object.keys(now.raws[DECK]!.layouts ?? {});
const sheetName = ({ how }: Step, { turn }: Now): string => `版式${how % 4 ? turn : how}`;
const nameIn = (file: string): string => file.replace(/^pages\/\d+[-_]/, "");

const placesIn = ({ raws }: Now): Place[] => [
  ...Object.entries(raws)
    .filter(([file]) => file !== DECK)
    .map(([file, raw]) => ({ at: { file }, blocks: (lang: string) => raw[lang]?.blocks ?? [] })),
  { at: { file: DECK }, blocks: lang => raws[DECK]!.master?.[lang] ?? [] },
  ...Object.entries<Record<string, Block[]>>(raws[DECK]!.layouts ?? {}).map(([layout, sides]) => ({
    at: { file: DECK, layout },
    blocks: (lang: string) => sides[lang] ?? [],
  })),
];
const anyBlock = () => true;
const anyText = (b: Block) => textKey(b) !== undefined;
const manyParas = (b: Block) => anyText(b) && parasIn(b).length > 1;

function spot(step: Step, now: Now, fits: (block: Block) => boolean) {
  const lang = pick(langsIn(now), step.lang),
    place = pick(
      either(placesIn(now), p => p.blocks(lang).some(fits)),
      step.place,
    ),
    block: Block = pick(either(place.blocks(lang), fits), step.block) ?? { id: "none" };
  return { at: { ...place.at, lang, id: block.id as string }, block };
}
const where = (step: Step, now: Now) => {
  const { at } = pick(placesIn(now), step.place);
  return { ...at, lang: pick(langsIn(now), step.lang) };
};
const pageAt = (step: Step, now: Now): string => pick(now.pages, step.place);
const variedAt = (step: Step, now: Now): string =>
  pick(
    either(now.pages, file => file in now.variants),
    step.place,
  );
const seatsAt = (file: string, now: Now): Group =>
  now.variants[file] ?? { use: 1, all: [{ n: 1, file }] };
const added = (now: Now) =>
  now.changes.filter(c => /^page-(add|copy)$/.test(c.op) && now.pages.includes(c.file));
const fresh = (now: Now): string => `pages/00-new${now.turn}.forge`;

function row(step: Step, now: Now, more: (rows: unknown[]) => object): Ask {
  const { at, block } = spot(step, now, b => "table" in b);
  return { ...at, ...more(block.table ?? []) };
}

function chartEdit({ how, much, words }: Step, block: Block): object {
  const rows: unknown[] = block.chart?.data?.table ?? [[]],
    wide = cellsIn(rows[0]).length;
  return pick(
    [
      { key: "type", value: pick(CHARTS, much) },
      { key: "cell", cell: [1 + (much % 4), 1 + (much % 2)], value: pick([27, 3.5, null], much) },
      { key: "cell", cell: [much % rows.length, 0], value: words },
      { key: "unit", value: words },
      { key: "labels", value: much % 2 === 0 },
      { key: "axis", edge: pick(["min", "max"], much), value: pick([null, 0, 60, 500], much) },
      { key: "category-add" },
      { key: "category-del", at: 1 + (much % rows.length) },
      { key: "series-add" },
      { key: "series-del", at: 1 + (much % wide) },
    ],
    how,
  );
}

function wording({ how, words }: Step): unknown {
  return pick(
    [
      words,
      { runs: [{ text: words }, { text: "重", st: "bold" }] },
      [{ text: words }, { text: "第二段" }],
    ],
    how,
  );
}

const MAKES = {
  "text": (step, now) => {
    const { at, block } = spot(step, now, b => anyText(b) || "table" in b),
      rows: unknown[] = block.table ?? [];
    return rows.length
      ? {
          ...at,
          cell: [step.how % (rows.length + 1), step.much % cellsIn(rows[0]).length],
          value: step.words,
        }
      : { ...at, value: wording(step) };
  },
  "bbox": (step, now) => {
    const { at, block } = spot(step, now, b => Array.isArray(b.bbox)),
      [x, y, width, height] = block.bbox ?? [0, 0, 100, 100];
    return {
      ...at,
      value: [x + step.how * 10 - 30, y + step.much * 10 - 30, width + (step.how % 3) * 8, height],
    };
  },
  "line": (step, now) => ({
    ...spot(step, now, b => "line" in b).at,
    value: [step.how * 20, 40, 300, 40 + step.much * 15],
  }),
  "fill": (step, now) => ({ ...spot(step, now, anyText).at, value: pick(PAINTS, step.much) }),
  "set": (step, now) => {
    const [key, values, on] = pick(STYLES, step.how);
    return { ...spot(step, now, on).at, key, value: pick(values, step.much) };
  },
  "add": (step, now) => {
    const kind = pick(DRAWN, step.how);
    return {
      ...where(step, now),
      id: `n${now.turn}`,
      value: {
        kind,
        ...(step.much % 2 ? { bbox: [step.much * 20, 60, 120, 90] } : {}),
        ...(kind === "table" ? { rows: 1 + (step.much % 4), cols: 2 } : {}),
        ...(kind === "image" ? { src: "assets/logo.svg" } : {}),
        ...(kind === "preset" ? { name: "star5" } : {}),
      },
    };
  },
  "paste": (step, now) => {
    const from = spot({ ...step, place: step.how }, now, anyBlock),
      { blocks } = placesIn(now).find(
        p => p.at.file === from.at.file && p.at.layout === from.at.layout,
      )!;
    return {
      ...where(step, now),
      ids: [`n${now.turn}`],
      value: {
        blocks: Object.fromEntries(
          langsIn(now).map(lang => [lang, [blocks(lang).find(b => b.id === from.at.id) ?? null]]),
        ),
      },
    };
  },
  "delete": (step, now) => spot(step, now, anyBlock).at,
  "para-add": (step, now) => {
    const { at, block } = spot(step, now, anyText);
    return {
      ...at,
      at: step.how % (parasIn(block).length + 2),
      ...(step.much % 2 ? { value: step.words } : {}),
    };
  },
  "para-del": (step, now) => {
    const { at, block } = spot(step, now, manyParas);
    return { ...at, at: step.how % parasIn(block).length };
  },
  "para-move": (step, now) => {
    const { at, block } = spot(step, now, manyParas),
      size = parasIn(block).length;
    return { ...at, at: step.how % size, to: step.much % size };
  },
  "row-add": (step, now) =>
    row(step, now, rows => ({
      at: step.how % (rows.length + 2),
      ...(step.much % 2 ? { value: cellsIn(rows[0] ?? []).map(() => step.words) } : {}),
    })),
  "row-del": (step, now) => row(step, now, rows => ({ at: step.how % (rows.length + 1) })),
  "row-move": (step, now) =>
    row(step, now, ({ length }) => ({ at: step.how % length, to: step.much % length })),
  "chart": (step, now) => {
    const { at, block } = spot(step, now, b => "chart" in b);
    return { ...at, ...chartEdit(step, block) };
  },
  "layout": (step, now) => ({
    file: pageAt(step, now),
    value: pick([...layoutsIn(now), null, "没有的版式"], step.how),
  }),
  "transition": (step, now) => ({
    file: pageAt(step, now),
    value: pick(["fade", "push", "morph", "none", null], step.how),
  }),
  "rename": (step, now) => ({
    file: DECK,
    layout: pick(layoutsIn(now), step.place),
    value: sheetName(step, now),
  }),
  "layout-add": (step, now) => ({
    file: DECK,
    value: sheetName(step, now),
    ...(step.much % 2 ? { layout: pick(layoutsIn(now), step.place) } : {}),
  }),
  "layout-copy": (step, now) => ({
    file: DECK,
    layout: pick(layoutsIn(now), step.place),
    value: sheetName(step, now),
  }),
  "layout-del": (step, now) => ({ file: DECK, layout: pick(layoutsIn(now), step.place) }),
  "page-add": (step, now) => ({
    file: fresh(now),
    after: pageAt(step, now),
    value: pick([null, ...layoutsIn(now)], step.how),
    ...(step.much % 3 ? { kit: pick(now.samples, step.much) } : {}),
  }),
  "page-copy": (step, now) => ({
    file: fresh(now),
    of: pageAt(step, now),
    ...(step.how % 2 ? { after: pick(now.pages, step.much) } : {}),
  }),
  "page-del": (step, now) => ({
    file: pick(
      either(
        now.pages,
        file => step.how % 4 === 0 || now.archived || added(now).some(c => c.file === file),
      ),
      step.place,
    ),
  }),
  "page-order": (step, now) => {
    const named = now.pages.toSorted((a, b) => (nameIn(a) < nameIn(b) ? -1 : 1)),
      moved = [
        ...new Set([pick(named, step.place), ...(step.how % 3 ? [] : [pick(named, step.block)])]),
      ],
      rest = now.pages.filter(file => !moved.includes(file)),
      at = step.much % (rest.length + 1),
      under = rest[at];
    return {
      file: moved[0]!,
      moved,
      value: rest.toSpliced(at, 0, ...moved),
      ...(under && now.raws[under]!.section !== undefined && step.how % 2 ? { under } : {}),
    };
  },
  "page-hide": (step, now) => ({ file: pageAt(step, now) }),
  "page-show": (step, now) => ({
    file: pick(
      either(now.pages, file => now.raws[file]!.hidden === true),
      step.place,
    ),
  }),
  "page-section": (step, now) => ({
    file: pageAt(step, now),
    value: pick([`节${step.much}`, step.words, null], step.how),
  }),
  "for": (step, now) => ({ ...spot(step, now, anyBlock).at, value: pick(READERS, step.much) }),
  "page-for": (step, now) => ({ file: pageAt(step, now), value: pick(READERS, step.much) }),
  "notes": (step, now) => {
    const files = Object.keys(now.raws).filter(file => file !== DECK),
      file = pick(files, step.place),
      lang = pick(langsIn(now), step.lang),
      notes: unknown[] = now.raws[file]![lang]?.notes ?? [],
      note = { text: step.words, ...(step.much % 2 ? { for: ["internal"] } : {}) };
    return {
      file,
      lang,
      value: pick([[...notes, note], [note], notes.slice(1)], step.how),
    };
  },
  "look": (step, now) => ({ file: DECK, value: pick(now.looks, step.much) }),
  "variant-add": (step, now) => {
    const file = pageAt(step, now);
    return {
      file,
      ...(step.how % 2 && file in now.variants
        ? { n: pick(seatsAt(file, now).all, step.much).n }
        : {}),
      ...(step.how % 3 ? {} : { note: `说明${step.words}` }),
    };
  },
  "variant-use": (step, now) => {
    const file = variedAt(step, now),
      { use, all } = seatsAt(file, now);
    return {
      file,
      n: pick(
        either(all, v => v.n !== use),
        step.how,
      ).n,
    };
  },
  "variant-del": (step, now) => {
    const file = variedAt(step, now);
    return { file, n: pick(seatsAt(file, now).all, step.much).n };
  },
  "variant-note": (step, now) => {
    const file = variedAt(step, now);
    return { file, n: pick(seatsAt(file, now).all, step.how).n, note: step.words };
  },
  "variant-order": (step, now) => {
    const file = variedAt(step, now),
      { all } = seatsAt(file, now);
    return { file, n: pick(all, step.how).n, to: 1 + (step.much % all.length) };
  },
} satisfies Record<string, Make>;

export type Kind = keyof typeof MAKES;
export const COVERED = Object.keys(MAKES) as Kind[];
export const LEFT_OUT = ["image", "web-text", "web-source"];
const JOINS: readonly Kind[] = [
  "bbox",
  "fill",
  "set",
  "line",
  "for",
  "page-for",
  "look",
  "page-order",
];

export type Step = {
  kind: Kind;
  place: number;
  block: number;
  lang: number;
  how: number;
  much: number;
  words: string;
  dragged: boolean;
  late: boolean;
  wrong: boolean;
};

export const seldom = (of: number) =>
  fc.nat(of).map(
    n => n === of,
    on => (on === true ? of : 0),
  );
const PLAIN: Omit<Step, "kind"> = {
  place: 1,
  block: 0,
  lang: 0,
  how: 3,
  much: 2,
  words: "字",
  dragged: false,
  late: false,
  wrong: false,
};
export const everyKind = (most: number, wrong: boolean): Step[][] =>
  Array.from({ length: Math.ceil(COVERED.length / most) }, (_, k) =>
    COVERED.slice(k * most, (k + 1) * most).map(kind => ({
      ...PLAIN,
      kind,
      wrong,
      ...(wrong ? { how: 0 } : {}),
    })),
  );

export const steps = (most: number) =>
  fc.array(
    fc.record<Step>({
      kind: fc.constantFrom(...COVERED),
      place: fc.nat(11),
      block: fc.nat(23),
      lang: fc.nat(1),
      how: fc.nat(11),
      much: fc.nat(11),
      words: fc.string({ unit: "grapheme", maxLength: 6 }),
      dragged: seldom(3),
      late: seldom(6),
      wrong: seldom(6),
    }),
    { maxLength: most, size: "max" },
  );

const spoilt = ({ how }: Step): object =>
  pick(
    [
      { file: GONE, after: GONE, moved: [GONE] },
      { value: 7 },
      { rev: "旧" },
      { id: "gone", n: 99 },
    ],
    how,
  );

const needsLayout: [Kind, (now: Now) => boolean] = ["layout-add", now => !layoutsIn(now).length],
  needsVariant: [Kind, (now: Now) => boolean] = [
    "variant-add",
    now => !Object.keys(now.variants).length,
  ];
const NEEDS: Partial<Record<Kind, [Kind, (now: Now) => boolean, Partial<Step>?]>> = {
  "line": [
    "add",
    now =>
      !placesIn(now).some(p => langsIn(now).some(lang => p.blocks(lang).some(b => "line" in b))),
    { how: DRAWN.indexOf("line") },
  ],
  "layout": needsLayout,
  "rename": needsLayout,
  "layout-copy": needsLayout,
  "layout-del": needsLayout,
  "page-del": ["page-add", now => !now.archived && !added(now).length],
  "page-show": ["page-hide", now => !now.pages.some(file => now.raws[file]!.hidden === true)],
  "variant-use": needsVariant,
  "variant-del": needsVariant,
  "variant-note": needsVariant,
  "variant-order": needsVariant,
};

export type Turn = {
  kind: Kind;
  ask: Ask;
  late: boolean;
  status: number;
  error: string | null;
  took: "refused" | "nothing" | "added" | "joined" | "dropped";
  changed: string[];
  listed: string[];
};

export function snapshot(dir: string): Map<string, Buffer> {
  return new Map(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1))
      .filter(path => !/^(\.git|review)\//.test(path))
      .sort()
      .map(path => [path, readFileSync(join(dir, path))]),
  );
}

export const differing = (a: Map<string, Buffer>, b: Map<string, Buffer>): string[] =>
  [...new Set([...a.keys(), ...b.keys()])]
    .filter(path => {
      const [was, now] = [a.get(path), b.get(path)];
      return !was || !now || !was.equals(now);
    })
    .sort();

function sources(dir: string): Map<string, Buffer> {
  const files = snapshot(dir);
  files.delete("index.html");
  return files;
}

export async function listed(deck: Door): Promise<Now["changes"]> {
  return (await deck.call("GET", "/api/changes")).body.changes;
}

export async function walk(deck: Door, walked: readonly Step[]): Promise<Turn[]> {
  const kit = (await deck.call("GET", "/api/kit")).body,
    names = (list: { name: string }[]) => list.map(one => one.name),
    trace: Turn[] = [];
  let before = sources(deck.dir),
    changes = await listed(deck),
    opening: Record<string, string> | undefined;

  const look = async (): Promise<Now> => {
    const { raws, revs, pages, variants, mustKeep } = (await deck.call("GET", "/api/edit")).body;
    opening ??= revs as Record<string, string>;
    return {
      raws,
      revs,
      pages,
      variants,
      archived: mustKeep === "",
      changes,
      looks: names(kit.looks),
      samples: names(kit.samples),
      turn: trace.length,
    };
  };

  const take = async (step: Step, now: Now, join?: string): Promise<string | undefined> => {
    const right: Ask = MAKES[step.kind](step, now),
      ask: Ask = { ...right, ...(step.wrong ? spoilt(step) : {}) },
      source = (right.of as string | undefined) ?? right.file,
      last = changes.at(-1)?.id;
    const { status, body } = await deck
      .post("/api/edit", {
        rev: (step.late ? opening![source] : undefined) ?? now.revs[source],
        ...ask,
        op: step.kind,
        revs: now.revs,
        pages: now.pages,
        join,
        ...(step.kind === "page-del"
          ? { added: added(now).find(c => c.file === ask.file)?.id }
          : {}),
      })
      .catch((e: unknown) => ({ status: 500, body: { error: String(e) } as Reply["body"] }));
    const after = sources(deck.dir),
      id: string | undefined = body.change?.id;
    changes = await listed(deck);
    trace.push({
      kind: step.kind,
      ask,
      late: step.late,
      status,
      error: body.error ?? null,
      took:
        status !== 200
          ? "refused"
          : id === undefined
            ? "nothing"
            : body.undo?.id !== id
              ? "dropped"
              : id === last
                ? "joined"
                : "added",
      changed: differing(before, after),
      listed: changes.map(c => c.op),
    });
    before = after;
    return body.undo?.id === id ? id : undefined;
  };

  for (const step of walked) {
    let now = await look();
    const [kind, missing, more] = NEEDS[step.kind] ?? [];
    if (missing?.(now)) {
      await take({ ...step, ...more, kind: kind!, wrong: false }, now);
      now = await look();
    }
    const id = await take(step, now);
    if (step.dragged && id !== undefined && JOINS.includes(step.kind))
      await take({ ...step, much: step.much + 1 }, await look(), id);
  }
  return trace;
}
