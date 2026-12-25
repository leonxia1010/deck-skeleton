import type { Json, Raw } from "./deck.ts";

type List = readonly Json[];
type Span = { row: number; column: number; down: number; across: number };

const COVERED = { merged: true };

const isRaw = (v: Json | undefined): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const cellsIn = (row: Json | undefined): List => (Array.isArray(row) ? row : isRaw(row) && Array.isArray(row.tr) ? row.tr : []);

const spanOf = (cell: Json | undefined, key: "rowspan" | "colspan") => (isRaw(cell) ? Math.max(Number(cell[key] ?? 1) || 1, 1) : 1);
const isCovered = (cell: Json | undefined) => isRaw(cell) && Boolean(cell.merged);

export function spansIn(table: List): Span[] | null {
  const grid = table.map(cellsIn), width = grid[0]?.length ?? 0;
  const spans = grid.flatMap((cells, row) => cells.flatMap((cell, column): Span[] => {
    const [down, across] = [spanOf(cell, "rowspan"), spanOf(cell, "colspan")];
    return !isCovered(cell) && (down > 1 || across > 1) ? [{ row, column, down, across }] : [];
  }));
  const under = spans.flatMap(({ row, column, down, across }) => Array.from({ length: down * across - 1 }, (_, k) => [row + Math.floor((k + 1) / across), column + ((k + 1) % across)] as const));
  const covered = grid.flat().filter(isCovered).length;
  if (!spans.length && !covered) return [];
  const fits = grid.every(cells => cells.length === width) && under.every(([r, c]) => isCovered(grid[r]?.[c])) && new Set(under.map(String)).size === under.length && under.length === covered;
  return fits ? spans : null;
}

function withCells(row: Json, cells: Json[]): Json {
  return isRaw(row) ? { ...row, tr: cells } : cells;
}

function tall(cell: Json, down: number): Json {
  const { rowspan: _, ...rest } = cell as Raw;
  return down > 1 ? { ...rest, rowspan: down } : rest;
}

function putCell(table: List, row: number, column: number, cell: Json): Json[] {
  return table.map((line, r) => (r === row ? withCells(line, cellsIn(line).with(column, cell)) : line));
}

export function rowIn(table: List, at: number, row: Json, spans: readonly Span[]): Json[] {
  if (!spans.length) return table.toSpliced(at, 0, row);
  const across = spans.filter(s => s.row < at && at < s.row + s.down);
  let reach = 0;
  const cells = cellsIn(row).map((cell, c) => {
    if (across.some(s => c >= s.column && c < s.column + s.across)) return COVERED;
    if (isCovered(cell)) return c < reach ? cell : "";
    reach = c + spanOf(cell, "colspan");
    return isRaw(cell) ? tall(cell, 1) : cell;
  });
  return across.reduce((made, s) => putCell(made, s.row, s.column, tall(cellsIn(made[s.row])[s.column]!, s.down + 1)), [...table]).toSpliced(at, 0, withCells(row, cells));
}

export function rowOut(table: List, at: number, spans: readonly Span[]): Json[] {
  const across = spans.filter(s => s.down > 1 && s.row <= at && at < s.row + s.down);
  return across.reduce((made, s) => putCell(made, s.row === at ? at + 1 : s.row, s.column, tall(cellsIn(made[s.row])[s.column]!, s.down - 1)), [...table]).toSpliced(at, 1);
}

export function tearsSpan(at: number, to: number, spans: readonly Span[]): boolean {
  return spans.some(({ row, down }) => {
    const top = row > at ? row - 1 : row;
    return down > 1 && ((at >= row && at < row + down) || (to > top && to < top + down));
  });
}
