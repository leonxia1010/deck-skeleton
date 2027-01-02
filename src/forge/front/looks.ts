import type { Json } from "../deck.ts";
import { DEFAULT_SIZE } from "../../pptx/defaults.ts";
import { regionsAt } from "../../pptx/table-style.ts";
import { cellsOf, refKey, refOf, textKey } from "./address.js";
import { fills, frame, kindOf, rowsOf } from "./canvas.js";
import type { CommandId } from "./commands.ts";
import { act, blockOf, deckNow, opAt, opFor, pend, rawOf, whenDrawn } from "./doc.js";
import { copy, isObj, same, without } from "./dom.js";
import * as host from "./host.ts";
import { type Choice, openMenu, type Spot } from "./menu.ts";
import { paintOfFill } from "./paint.ts";
import { LISTS, recorded, SAID } from "../recorded.ts";
import { commit } from "./text.js";

type Raw = Readonly<Record<string, unknown>>;
export type Listed = "" | "ul" | "ol";
export type Edge = "stroke" | "line_width" | "dash";
export type Trait = "font_size" | "alignment" | "line_spacing" | "corner_radius" | "opacity" | Edge;
type Ref = {
  readonly file: string;
  readonly layout?: string;
  readonly lang: string;
  readonly id: string;
};

const SIZE = /^\d+(?:\.\d+)?pt$/i,
  FLAGS = ["bold", "italic", "underline", "strike"],
  THIN = 0.75;
const LINES = ["line", "lines", "path"];

const only = <T>(values: readonly T[]): T | undefined =>
  values.every(value => value === values[0]) ? values[0] : undefined;
const tokens = (st: unknown): string[] =>
  typeof st === "string"
    ? st
        .split(",")
        .map(token => token.trim())
        .filter(Boolean)
    : [];
export function styles(): Raw {
  const deck: Raw = deckNow();
  return isObj(deck.styles) ? (deck.styles as Raw) : {};
}
const opened = (st: unknown): string[] =>
  tokens(st).flatMap(token =>
    token.startsWith("@") ? tokens(styles()[token.slice(1).trim()]) : [token],
  );
const sizeOf = (st: unknown): number | null => {
  const size = opened(st).findLast(token => SIZE.test(token));
  return size === undefined ? null : parseFloat(size);
};
const nameOf = (st: unknown): string | null =>
  tokens(st)
    .findLast(token => token.startsWith("@"))
    ?.slice(1)
    .trim() ?? null;

function wordsAt(ref: Ref, block: Raw): unknown {
  const typed = (pend as Record<string, { value: unknown }>)[`${refKey(ref)}|`];
  return typed ? typed.value : block[textKey(block)!];
}
const parasIn = (value: unknown): unknown[] =>
  Array.isArray(value) ? value.flat(Infinity) : [value];
const from = (paras: readonly unknown[], block: Raw, key: string): unknown[] =>
  paras.map(para => (isObj(para) ? (para as Raw)[key] : undefined) ?? block[key] ?? deckNow()[key]);

const styleOf = (block: Raw, paras: readonly unknown[]) =>
  paras.map(para => (isObj(para) && nameOf((para as Raw).st)) || nameOf(block.st));
function listedAs(para: unknown): Listed {
  const list = isObj(para) ? (para as Raw).list : null;
  if (!list) return "";
  return (
    isObj(list)
      ? ["number", "ordered", "ol"].includes(String((list as Raw).type))
      : /^\s*ol/i.test(String(list))
  )
    ? "ol"
    : "ul";
}

function sizesDrawn(node: Element): number[] {
  return [...node.querySelectorAll<HTMLElement>(":scope > .tb .p, .cell .p")].flatMap(para => {
    const runs = [...para.querySelectorAll<HTMLElement>("[data-r]")].filter(run =>
      run.textContent!.trim(),
    );
    return (runs.length ? runs : [para]).map(
      run =>
        parseFloat(
          run.closest<HTMLElement>("[data-fs]")?.dataset.fs ?? getComputedStyle(run).fontSize,
        ) / 2,
    );
  });
}
export type Look = {
  readonly style: string | null | undefined;
  readonly size: number | undefined;
  readonly align: string | undefined;
  readonly spacing: number | string | undefined;
  readonly list: Listed | undefined;
  readonly radius: number | undefined;
  readonly opacity: number;
  readonly stroke: unknown;
  readonly width: number;
  readonly dash: string;
};
export function lookOf(node: Element): Look {
  const block: Raw = rawOf(node) ?? {},
    paras = textKey(block) ? parasIn(wordsAt(refOf(node) as Ref, block)) : [],
    drawn = sizesDrawn(node),
    shape = kindOf(node) === "image" ? block.clip : block;
  const deck: Raw = deckNow(),
    radius = isObj(shape) ? ((shape as Raw).corner_radius ?? 0) : 0;
  return {
    style: only(styleOf(block, paras)),
    size: drawn.length
      ? only(drawn.map(size => Math.round(size * 100) / 100))
      : (sizeOf(block.st) ?? sizeOf(deck.st) ?? DEFAULT_SIZE),
    align: only(
      from(paras, block, "alignment").map(value => (typeof value === "string" ? value : "left")),
    ),
    spacing: only(
      from(paras, block, "line_spacing").map(value =>
        typeof value === "number" || typeof value === "string" ? value : 1,
      ),
    ),
    list: only(paras.map(listedAs)),
    radius: typeof radius === "number" ? radius : undefined,
    opacity: typeof block.opacity === "number" ? block.opacity : 1,
    stroke: block.stroke ?? deck.stroke ?? (LINES.includes(kindOf(node)!) ? "#000000" : null),
    width: typeof block.line_width === "number" ? block.line_width : THIN,
    dash: typeof block.dash === "string" ? block.dash : "solid",
  };
}

export function dressCell(cell: HTMLElement): void {
  const [row, col] = cell.dataset.cell!.split(",").map(Number) as [number, number],
    table = rawOf(cell.closest(".b")!) as Raw,
    lines: unknown[] = rowsOf(table),
    rows: unknown[][] = lines.map(line => cellsOf(line) ?? []);
  const styled = regionsAt(
    table.table_style as Json | undefined,
    rows.length,
    Math.max(...rows.map(cells => cells.length)),
    row,
    col,
  ).map(({ look }) => look);
  const worn = [...styled, table, lines[row], rows[row]![col]].flatMap(part =>
    isObj(part) ? opened((part as Raw).st) : [],
  );
  const colour = worn.findLast(token => token.startsWith("#")),
    wears = (flag: string) => worn.findLast(token => token.replace(/^-/, "") === flag) === flag;
  for (const para of cell.querySelectorAll<HTMLElement>(".p")) {
    if (colour) para.style.color = paintOfFill(colour).css;
    if (wears("bold")) para.style.fontWeight = "700";
    if (wears("italic")) para.style.fontStyle = "italic";
  }
}

const bare = (stroke: unknown) => stroke == null || stroke === "none";
export function setLook(node: Element, key: Trait, value: unknown): void {
  const { stroke } = lookOf(node);
  act([
    ...((key === "line_width" || key === "dash") && bare(stroke)
      ? [opFor(node, "set", { key: "stroke", value: "#tx1" })]
      : []),
    opFor(node, "set", { key, value }),
  ]);
}
export function canRound(node: Element): boolean {
  const { clip } = (rawOf(node) ?? {}) as { clip?: Raw };
  return (
    kindOf(node) === "rect" ||
    (kindOf(node) === "image" &&
      !["circle", "ellipse", "path"].some(shape => clip && shape in clip))
  );
}

type Reword = {
  readonly what: string;
  readonly now: (block: Raw, paras: readonly unknown[]) => unknown;
  readonly change: (para: Raw, block: Raw) => Raw;
};
function reword(node: Element, how: Reword): void {
  commit();
  const ref = refOf(node) as Ref;
  whenDrawn(() => rewordAt(ref, how));
}
function rewordAt(mine: Ref, { what, now, change }: Reword): void {
  const read = (lang: string) => {
    const ref: Ref = { ...mine, lang },
      block: Raw | null = blockOf(ref),
      value = block && textKey(block) ? wordsAt(ref, block) : undefined;
    return value === undefined ? null : { ref, block: block!, value, paras: parasIn(value) };
  };
  const here = read(mine.lang);
  if (!here) return;
  const twins = [
    here,
    ...(host.deck.langs as string[]).filter(lang => lang !== mine.lang).map(read),
  ].flatMap(each =>
    each && same(now(each.block, each.paras), now(here.block, here.paras)) ? [each] : [],
  );
  const batch = `l${Date.now().toString(36)}`,
    ops = twins.flatMap(({ ref, block, value, paras }) => {
      const next = paras.map(para =>
          change(isObj(para) ? copy(para) : { text: para ?? "" }, block),
        ),
        whole = Array.isArray(value) ? next : next[0]!;
      return same(whole, value)
        ? []
        : [opAt(ref, "text", { value: whole, what, ...(twins.length > 1 ? { batch } : {}) })];
    });
  act(ops);
}
export function setStyle(node: Element, name: string): void {
  const change = (para: Raw, block: Raw): Raw => {
    const gone = opened(block.st).map(token => token.toLowerCase()),
      kept = opened(`@${name}`).map(token => token.toLowerCase());
    const off = FLAGS.filter(
      flag => gone.includes(flag) && !kept.some(token => token.endsWith(flag)),
    ).map(flag => `-${flag}`);
    const strip = (run: unknown) => {
      if (!isObj(run)) return run;
      const st = tokens((run as Raw).st)
        .filter(token => !token.startsWith("@") && !SIZE.test(token))
        .join(", ");
      return { ...without(run, ["st"]), ...(st ? { st } : {}) };
    };
    return {
      ...para,
      ...(Array.isArray(para.runs) ? { runs: para.runs.map(strip) } : {}),
      st: [`@${name}`, ...off].join(", "),
    };
  };
  reword(node, { what: recorded(SAID.style, { name }), now: styleOf, change });
}
const LISTED: readonly (readonly [Listed, string])[] = [
  ["", recorded(SAID.listless)],
  ["ul", recorded(LISTS.ul)],
  ["ol", recorded(LISTS.ol)],
];
export const listName = (list: Listed | undefined) => LISTED.find(([id]) => id === list)?.[1] ?? "";
export function setList(node: Element, list: Listed): void {
  reword(node, {
    what: list ? recorded(SAID.list, { list: listName(list) }) : recorded(SAID.listless),
    now: (_, paras) => paras.map(listedAs),
    change: para => ({ ...without(para, ["list"]), ...(list ? { list } : {}) }),
  });
}

const pick = (
  id: CommandId,
  label: string,
  on: boolean,
  run: () => void,
  more: Partial<Choice> = {},
): Choice => ({ id, label, ticked: on, on, run: () => on || run(), ...more });
export function styleMenu(at: Spot, node: Element): void {
  const now = lookOf(node).style;
  openMenu(
    at,
    Object.entries(styles()).map(([name, st]) => {
      const size = sizeOf(st),
        bold = opened(st).some(token => token.toLowerCase() === "bold");
      return pick("text-style-menu", name, name === now, () => setStyle(node, name), {
        key: size === null ? "" : `${size}`,
        font: `${bold ? 700 : 400} ${Math.min(21, 12 + ((size ?? DEFAULT_SIZE) * 2) / 11)}px/1.2 -apple-system,"PingFang SC",sans-serif`,
      });
    }),
  );
}
export const ALIGNS = [
  ["left", "wordsLeft", "靠左"],
  ["center", "wordsCentre", "居中"],
  ["right", "wordsRight", "靠右"],
] as const;
export function alignMenu(at: Spot, node: Element): void {
  const now = lookOf(node).align;
  openMenu(
    at,
    ALIGNS.map(([value, icon, label]) =>
      pick("text-align-menu", label, value === now, () => setLook(node, "alignment", value), {
        icon,
      }),
    ),
  );
}
export function listMenu(at: Spot, node: Element): void {
  const now = lookOf(node).list;
  openMenu(
    at,
    LISTED.map(([value, label]) =>
      pick("text-list-menu", label, value === now, () => setList(node, value)),
    ),
  );
}
export function cornerMenu(at: Spot, node: Element): void {
  const { radius } = lookOf(node),
    [, , width, height] = frame(node) as number[],
    round = Math.round(Math.min(width!, height!) * 50) / 100;
  const ways = (
    [
      ["不要", 0],
      ["小", 8],
      ["中", 16],
      ["大", 32],
    ] as const
  ).filter(([, value]) => value < round);
  openMenu(
    at,
    [...ways, ["最圆", round] as const].map(([label, value]) =>
      pick("corner-menu", label, value === round ? (radius ?? 0) >= round : radius === value, () =>
        setLook(node, "corner_radius", value),
      ),
    ),
  );
}
export const edgePaint = (stroke: unknown) =>
  bare(stroke) ? { css: "", label: "不要边线" } : paintOfFill(stroke);
export const isLine = (node: Element) => kindOf(node) === "line";
export function strokeMenu(at: Spot, node: Element): void {
  const { stroke } = lookOf(node),
    choice = (label: string, value: string | null, swatch: string): Choice => ({
      id: "stroke-menu",
      label,
      swatch,
      on: value === stroke || (value === null && bare(stroke)),
      run: () => setLook(node, "stroke", value),
    });
  openMenu(at, [
    {
      swatches: (fills() as [string, string, string][]).map(([name, value, css]) =>
        choice(name, value, css),
      ),
    },
    ...(isLine(node) ? [] : [choice("不要边线", null, "")]),
  ]);
}
export const DASHES = [
  ["solid", "solid", "实线"],
  ["dashed", "dashes", "虚线"],
  ["dotted", "dots", "点线"],
] as const;
