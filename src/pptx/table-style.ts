import type { Tag } from "./oxml.ts";
import type { Json, JsonObject } from "./schema.ts";

export type Side = "left" | "right" | "top" | "bottom";
export type Span = Readonly<{ top: number; bottom: number; left: number; right: number }>;
export type Region = Readonly<{ look: JsonObject; area: Span }>;

export const CELL_SIDES: readonly (readonly [side: Side, tag: Tag])[] = [
  ["left", "a:lnL"],
  ["right", "a:lnR"],
  ["top", "a:lnT"],
  ["bottom", "a:lnB"],
];
export const REGIONS = [
  "all",
  "odd_rows",
  "even_rows",
  "odd_cols",
  "even_cols",
  "last_col",
  "first_col",
  "last_row",
  "first_row",
  "bottom_right",
  "bottom_left",
  "top_right",
  "top_left",
] as const;
export type RegionName = (typeof REGIONS)[number];

const INSIDE: Readonly<Record<Side, string>> = {
  left: "bw_inside_v",
  right: "bw_inside_v",
  top: "bw_inside_h",
  bottom: "bw_inside_h",
};

const isLook = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function regionsAt(
  style: Json | undefined,
  rows: number,
  columns: number,
  row: number,
  column: number,
): Region[] {
  if (!isLook(style)) return [];
  const taken = (name: RegionName) => (isLook(style[name]) ? 1 : 0);
  const [lastRow, lastColumn] = [rows - 1, columns - 1];
  const across: Span = { top: row, bottom: row, left: 0, right: lastColumn },
    down: Span = { top: 0, bottom: lastRow, left: column, right: column },
    corner: Span = { top: row, bottom: row, left: column, right: column };
  const band = (at: number, from: number, to: number) =>
    at < from || at > to ? null : (at - from) % 2 ? "even" : "odd";
  const [rowBand, columnBand] = [
    band(row, taken("first_row"), lastRow - taken("last_row")),
    band(column, taken("first_col"), lastColumn - taken("last_col")),
  ];
  const places: Readonly<Record<RegionName, readonly [here: boolean, area: Span]>> = {
    all: [true, { top: 0, bottom: lastRow, left: 0, right: lastColumn }],
    odd_rows: [rowBand === "odd", across],
    even_rows: [rowBand === "even", across],
    odd_cols: [columnBand === "odd", down],
    even_cols: [columnBand === "even", down],
    last_col: [column === lastColumn, down],
    first_col: [column === 0, down],
    last_row: [row === lastRow, across],
    first_row: [row === 0, across],
    bottom_right: [row === lastRow && column === lastColumn, corner],
    bottom_left: [row === lastRow && column === 0, corner],
    top_right: [row === 0 && column === lastColumn, corner],
    top_left: [row === 0 && column === 0, corner],
  };
  return REGIONS.flatMap(name => {
    const look = style[name],
      [here, area] = places[name];
    return here && isLook(look) ? [{ look, area }] : [];
  });
}

export function lineAt(
  regions: readonly Region[],
  side: Side,
  cell: Span,
): Readonly<{ width: number; stroke: Json | undefined }> | undefined {
  return regions
    .flatMap(({ look, area }) => {
      const width = look[area[side] === cell[side] ? `bw_${side}` : INSIDE[side]];
      return typeof width === "number" ? [{ width, stroke: look.stroke }] : [];
    })
    .at(-1);
}
