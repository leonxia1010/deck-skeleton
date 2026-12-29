import type { Json, Raw } from "./deck.ts";

type List = readonly Json[];
type Range = readonly [from: number, to: number];
type Shift = { rows: Range | null; columns: Range | null };
type Span = { row: number; column: number; down: number; across: number };
export type Trail = { first: List; last: List; shifts: readonly Shift[] };

const COVERED = { merged: true };

const isRaw = (v: Json | undefined): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b);
export const cellsIn = (row: Json | undefined): List =>
  Array.isArray(row) ? row : isRaw(row) && Array.isArray(row.tr) ? row.tr : [];
const isEmpty = (v: Json) => (isRaw(v) ? (v.runs ?? v.text ?? "") : v) === "";

export const isLines = (v: Json | undefined): v is Json[] =>
  Array.isArray(v) && !(v.length > 0 && v.every(x => typeof x === "number"));

function partsOf(line: Json): List {
  if (!isRaw(line)) return Array.isArray(line) ? line : [line];
  return Array.isArray(line.tr)
    ? line.tr
    : [typeof line.id === "string" ? line.id : (line.runs ?? line.text ?? line)];
}

function likeness(a: Json, b: Json): number {
  if (same(a, b)) return Infinity;
  const others = partsOf(b);
  return partsOf(a).filter((part, k) => !isEmpty(part) && same(part, others[k])).length;
}

function shifted(was: List, now: List): Range | null {
  const top = Math.min(was.length, now.length),
    run = (a: number, b: number) => same(was[a], was[b]) || same(now[a], now[b]);
  const spots = Array.from({ length: top }, (_, k) => k).filter(k => !same(was[k], now[k]));
  let [lo, hi] = [spots[0] ?? top, Infinity];
  if (was.length === now.length) {
    if (
      !spots.some(k =>
        spots.some(j => j !== k && likeness(was[k]!, now[j]!) > likeness(was[k]!, now[k]!)),
      )
    )
      return null;
    for (hi = spots.at(-1)!; hi + 1 < top && run(hi, hi + 1); hi++);
  }
  while (lo > 0 && run(lo - 1, lo)) lo--;
  return [lo, hi];
}

function columnsOf(table: List): List | null {
  const grid = table.map(cellsIn),
    width = grid[0]?.length ?? 0;
  return width && grid.every(row => row.length === width)
    ? Array.from({ length: width }, (_, c) => grid.map(row => row[c]!))
    : null;
}

export function shiftOf(was: List, now: List): Shift {
  const rows = shifted(was, now),
    [a, b] = rows ? [null, null] : [columnsOf(was), columnsOf(now)];
  return { rows, columns: a && b ? shifted(a, b) : null };
}

function astray(
  now: List,
  from: List,
  to: List,
  own: Range | null,
  later: readonly (Range | null)[],
): boolean {
  const changed = from.flatMap((line, k) => (same(line, to[k]) ? [] : [k])),
    inside = (k: number, [lo, hi]: Range) => k >= lo && k <= hi;
  if (
    later.some(
      range =>
        range &&
        (own ? range[0] <= own[1] && own[0] <= range[1] : changed.some(k => inside(k, range))),
    )
  )
    return true;
  return own !== null && from.some((line, k) => inside(k, own) && !same(line, now[k]));
}

export function strayed(now: List, from: List, to: List, trail?: Trail): boolean {
  const later = trail
      ? [shiftOf(from, trail.first), ...trail.shifts, shiftOf(trail.last, now)]
      : [shiftOf(from, now)],
    own = shiftOf(from, to);
  if (
    astray(
      now,
      from,
      to,
      own.rows,
      later.map(s => s.rows),
    )
  )
    return true;
  const [a, b, c] = own.rows
    ? [null, null, null]
    : [columnsOf(now), columnsOf(from), columnsOf(to)];
  return (
    a !== null &&
    b !== null &&
    c !== null &&
    astray(
      a,
      b,
      c,
      own.columns,
      later.map(s => s.columns),
    )
  );
}

const spanOf = (cell: Json | undefined, key: "rowspan" | "colspan") =>
  isRaw(cell) ? Math.max(Number(cell[key] ?? 1) || 1, 1) : 1;
const isCovered = (cell: Json | undefined) => isRaw(cell) && Boolean(cell.merged);

export function spansIn(table: List): Span[] | null {
  const grid = table.map(cellsIn),
    width = grid[0]?.length ?? 0;
  const spans = grid.flatMap((cells, row) =>
    cells.flatMap((cell, column): Span[] => {
      const [down, across] = [spanOf(cell, "rowspan"), spanOf(cell, "colspan")];
      return !isCovered(cell) && (down > 1 || across > 1) ? [{ row, column, down, across }] : [];
    }),
  );
  const under = spans.flatMap(({ row, column, down, across }) =>
    Array.from(
      { length: down * across - 1 },
      (_, k) => [row + Math.floor((k + 1) / across), column + ((k + 1) % across)] as const,
    ),
  );
  const covered = grid.flat().filter(isCovered).length;
  if (!spans.length && !covered) return [];
  const fits =
    grid.every(cells => cells.length === width) &&
    under.every(([r, c]) => isCovered(grid[r]?.[c])) &&
    new Set(under.map(String)).size === under.length &&
    under.length === covered;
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
  return table.map((line, r) =>
    r === row ? withCells(line, cellsIn(line).with(column, cell)) : line,
  );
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
  return across
    .reduce(
      (made, s) =>
        putCell(made, s.row, s.column, tall(cellsIn(made[s.row])[s.column]!, s.down + 1)),
      [...table],
    )
    .toSpliced(at, 0, withCells(row, cells));
}

export function rowOut(table: List, at: number, spans: readonly Span[]): Json[] {
  const across = spans.filter(s => s.down > 1 && s.row <= at && at < s.row + s.down);
  return across
    .reduce(
      (made, s) =>
        putCell(
          made,
          s.row === at ? at + 1 : s.row,
          s.column,
          tall(cellsIn(made[s.row])[s.column]!, s.down - 1),
        ),
      [...table],
    )
    .toSpliced(at, 1);
}

export function tearsSpan(at: number, to: number, spans: readonly Span[]): boolean {
  return spans.some(({ row, down }) => {
    const top = row > at ? row - 1 : row;
    return down > 1 && ((at >= row && at < row + down) || (to > top && to < top + down));
  });
}
