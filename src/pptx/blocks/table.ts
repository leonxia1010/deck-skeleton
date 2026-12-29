import type { Element } from "@xmldom/xmldom";
import { type Color, fillElement, type Paint, parsePaint } from "../color.ts";
import {
  type Context,
  child,
  get,
  margin as marginOf,
  paint,
  resolveBbox,
  textDefaults,
  warn,
} from "../context.ts";
import { clear, emu, find, findAll, is, sub, type Tag, xmlValue } from "../oxml.ts";
import { addTable, COORDINATE, inRange, POSITIVE_COORDINATE } from "../presentation.ts";
import { at, item, iterate, len, lookup, toInt, truthy } from "../../python.ts";
import { type Block, isObject, type Json, type JsonObject } from "../schema.ts";
import { lineAt, type Region, REGIONS, regionsAt, type Side, type Span } from "../table-style.ts";
import { configureBody, writeText } from "../text.ts";
import type { ShapeTree } from "./index.ts";
import { finish } from "./shapes.ts";

type Border = readonly [width: number, stroke: Paint];
export type Borders = Readonly<Record<Side, Border>>;
type Cell = Readonly<{
  tc: Element;
  content: Json;
  ctx: Context;
  borders: Borders;
  rowSpan: number;
  columnSpan: number;
}>;
type Position = `${number},${number}`;

const SIDES: readonly (readonly [Side, Tag])[] = [
  ["left", "a:lnL"],
  ["right", "a:lnR"],
  ["top", "a:lnT"],
  ["bottom", "a:lnB"],
];
const NEIGHBOURS: readonly (readonly [Side, number, number, Side])[] = [
  ["left", 0, -1, "right"],
  ["right", 0, 1, "left"],
  ["top", -1, 0, "bottom"],
  ["bottom", 1, 0, "top"],
];
const ANCHOR: Readonly<Record<string, string>> = {
  top: "t",
  center: "ctr",
  middle: "ctr",
  bottom: "b",
};
const DEFAULT_BORDER: Color = { rgb: "000000", alpha: 1 };
const MARGIN_NAMES = ["marL", "marR", "marT", "marB"] as const;
const MERGED = "range contains one or more merged cells";

const position = (row: number, column: number): Position => `${row},${column}`;

export function renderTable(shapes: ShapeTree, block: Block, ctx: Context): void {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, "table has no usable bbox; skipped");
    return;
  }
  const rows = iterate(block.table!).map(node =>
    isObject(node)
      ? ([Object.hasOwn(node, "tr") ? node.tr! : [], node] as const)
      : ([node, {}] as const),
  );
  const rowCount = rows.length;
  const columnCount = rows.reduce((most, [cells]) => Math.max(most, len(cells)), 0);
  if (!rowCount || !columnCount) {
    warn(ctx, "table has no cells; skipped");
    return;
  }
  if (is(shapes.tree, "p:grpSp")) {
    warn(ctx, "a table cannot be placed inside a PowerPoint group; skipped");
    return;
  }

  const [left, top, width, height] = bbox;
  const frame = addTable(shapes.tree, rowCount, columnCount, [
    emu(left),
    emu(top),
    emu(width),
    emu(height),
  ]);
  const table = find(find(find(frame, "a:graphic")!, "a:graphicData")!, "a:tbl")!;
  clear(find(table, "a:tblPr")!);
  const extent = find(find(frame, "p:xfrm")!, "a:ext")!;
  const gridColumns = findAll(find(table, "a:tblGrid")!, "a:gridCol");
  sizes(block, "col_widths", columnCount, width, ctx).forEach((size, index) => {
    gridColumns[index]!.setAttribute("w", inRange(BigInt(emu(size)), COORDINATE));
    extent.setAttribute("cx", inRange(total(gridColumns, "w"), POSITIVE_COORDINATE));
  });
  if (!Object.hasOwn(block, "row_heights"))
    warn(ctx, "table has no row_heights; rows share the bbox height evenly");
  const tableRows = findAll(table, "a:tr");
  sizes(block, "row_heights", rowCount, height, ctx).forEach((size, index) => {
    tableRows[index]!.setAttribute("h", inRange(BigInt(emu(size)), COORDINATE));
    extent.setAttribute("cy", inRange(total(tableRows, "h"), POSITIVE_COORDINATE));
  });

  checkStyle(block, ctx);
  const grid = tableRows.map(row => findAll(row, "a:tc"));
  const cells = new Map<Position, Cell>();
  rows.forEach(([values, rowNode], rowIndex) => {
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const value = columnIndex < len(values) ? item(values, columnIndex) : "";
      const node: JsonObject = isObject(value) ? value : {};
      if (truthy(node.merged)) continue;
      const regions = regionsAt(block.table_style, rowCount, columnCount, rowIndex, columnIndex),
        own = [block, rowNode, node];
      const cellCtx = cellContext(
        ctx,
        regions,
        own,
        `${ctx.path}/table/${rowIndex}/tr/${columnIndex}`,
      );
      const tc = grid[rowIndex]![columnIndex]!;
      const [rowSpan, columnSpan] = merge(
        grid,
        node,
        rowIndex,
        columnIndex,
        rowCount,
        columnCount,
        cellCtx,
      );
      const borders = bordersOf(cellCtx, regions, own, {
        top: rowIndex,
        bottom: rowIndex + rowSpan - 1,
        left: columnIndex,
        right: columnIndex + columnSpan - 1,
      });
      cells.set(position(rowIndex, columnIndex), {
        tc,
        content: content(value),
        ctx: cellCtx,
        borders,
        rowSpan,
        columnSpan,
      });
    }
  });

  const owners = new Map<Position, Position>();
  for (const [origin, cell] of cells) {
    const [row, column] = coordinates(origin);
    for (let rowOffset = 0; rowOffset < cell.rowSpan; rowOffset += 1) {
      for (let columnOffset = 0; columnOffset < cell.columnSpan; columnOffset += 1)
        owners.set(position(row + rowOffset, column + columnOffset), origin);
    }
  }
  for (const [origin, cell] of cells) writeCell(cell, sharedBorders(cells, owners, origin));
  finish(frame, block, "table", bbox, ctx, true);
}

function coordinates(origin: Position): readonly [number, number] {
  const [row, column] = origin.split(",").map(Number);
  return [row!, column!];
}

function total(nodes: readonly Element[], name: string): bigint {
  return nodes.reduce((sum, node) => sum + BigInt(node.getAttribute(name)!), 0n);
}

function isNumber(value: Json | undefined): value is number | boolean {
  return typeof value === "number" || typeof value === "boolean";
}

function sizes(block: Block, name: string, count: number, whole: number, ctx: Context): number[] {
  const given = block[name] ?? null;
  if (Array.isArray(given) && given.length === count && given.every(isNumber))
    return given.map(Number);
  if (given !== null)
    warn(ctx, `${name} must list ${count} numbers; an even split was used instead`);
  return Array.from({ length: count }, () => whole / count);
}

export function checkStyle(block: Block, ctx: Context): void {
  const style = block.table_style;
  if (style === undefined || style === null) return;
  if (!isObject(style)) return warn(ctx, "table_style must be an object of regions; ignored");
  const strange = Object.keys(style).filter(name => !(REGIONS as readonly string[]).includes(name));
  if (strange.length)
    warn(
      ctx,
      `table_style has no region ${strange.join(", ")}; the regions are ${REGIONS.join(", ")}`,
    );
}

export function cellContext(
  ctx: Context,
  regions: readonly Region[],
  own: readonly JsonObject[],
  path: string,
): Context {
  return [...regions.map(({ look }) => look), ...own].reduce(
    (inner, node) => child(inner, node, path),
    ctx,
  );
}

export function bordersOf(
  ctx: Context,
  regions: readonly Region[],
  own: readonly JsonObject[],
  span: Span,
): Borders {
  const shared = paint(ctx, "stroke") ?? DEFAULT_BORDER,
    recoloured = own.some(node => typeof node.stroke === "string");
  const borders = SIDES.map(([side]) => {
    const written = own.map(node => node[`bw_${side}`]).findLast(isNumber);
    if (written !== undefined) return [side, [Number(written), shared]] as const;
    const { width, stroke } = lineAt(regions, side, span) ?? { width: 0, stroke: undefined };
    return [
      side,
      [width, (!recoloured && typeof stroke === "string" ? parsePaint(stroke) : null) ?? shared],
    ] as const;
  });
  return Object.fromEntries(borders) as Borders;
}

function content(value: Json): Json {
  if (!isObject(value)) return value;
  if (Object.hasOwn(value, "runs")) return { runs: value.runs! };
  return Object.hasOwn(value, "text") ? value.text! : "";
}

function span(node: JsonObject, name: string): number {
  return Number(Object.hasOwn(node, name) ? toInt(node[name]!) : 1n);
}

function isMerged(tc: Element): boolean {
  return (
    ["gridSpan", "rowSpan"].some(name => Number(tc.getAttribute(name) || 1) > 1) ||
    ["hMerge", "vMerge"].some(name => tc.getAttribute(name) === "1")
  );
}

function setSpan(tc: Element, name: string, value: number): void {
  if (value === 1) tc.removeAttribute(name);
  else tc.setAttribute(name, String(value));
}

function place(grid: readonly Element[][], tc: Element): readonly [number, number] {
  const row = grid.findIndex(cells => cells.includes(tc));
  return [row, grid[row]!.indexOf(tc)];
}

function merge(
  grid: readonly Element[][],
  node: JsonObject,
  row: number,
  column: number,
  rowCount: number,
  columnCount: number,
  ctx: Context,
): readonly [number, number] {
  const rowSpan = span(node, "rowspan");
  const columnSpan = span(node, "colspan");
  if (rowSpan <= 1 && columnSpan <= 1) return [1, 1];
  const lastRow = row + rowSpan - 1;
  const lastColumn = column + columnSpan - 1;
  if (lastRow >= rowCount || lastColumn >= columnCount) {
    warn(ctx, "rowspan/colspan reaches outside the table; the cell was left unmerged");
    return [1, 1];
  }
  const [originRow, originColumn] = place(grid, at(at(grid, row), column));
  const [otherRow, otherColumn] = place(grid, at(at(grid, lastRow), lastColumn));
  const [top, bottom] = [Math.min(originRow, otherRow), Math.max(originRow, otherRow) + 1];
  const [first, after] = [
    Math.min(originColumn, otherColumn),
    Math.max(originColumn, otherColumn) + 1,
  ];
  const range = grid.slice(top, bottom).map(cells => cells.slice(first, after));
  if (range.flat().some(isMerged)) {
    warn(ctx, `cells could not be merged: ${MERGED}`);
    return [1, 1];
  }
  range[0]!.forEach(tc => setSpan(tc, "rowSpan", bottom - top));
  range.forEach(cells => setSpan(cells[0]!, "gridSpan", after - first));
  range.forEach(cells => cells.slice(1).forEach(tc => tc.setAttribute("hMerge", "1")));
  range.slice(1).forEach(cells => cells.forEach(tc => tc.setAttribute("vMerge", "1")));
  return [rowSpan, columnSpan];
}

function sharedBorders(
  cells: ReadonlyMap<Position, Cell>,
  owners: ReadonlyMap<Position, Position>,
  origin: Position,
): Borders {
  const [row, column] = coordinates(origin);
  const cell = cells.get(origin)!;
  const borders: Record<Side, Border> = { ...cell.borders };
  for (const [side, rowStep, columnStep, opposite] of NEIGHBOURS) {
    const reachRow = row + (rowStep > 0 ? cell.rowSpan : rowStep);
    const reachColumn = column + (columnStep > 0 ? cell.columnSpan : columnStep);
    const owner = owners.get(position(reachRow, reachColumn));
    const neighbour = owner === undefined ? undefined : cells.get(owner);
    if (neighbour && neighbour.borders[opposite][0] > borders[side][0])
      borders[side] = neighbour.borders[opposite];
  }
  return borders;
}

function writeCell(cell: Cell, borders: Borders): void {
  const { ctx, tc } = cell;
  const margin = marginOf(ctx);
  const vAlignment = get(ctx, "v_alignment");
  const txBody = find(tc, "a:txBody")!;
  configureBody(txBody, { margin, vAlignment });
  writeText(txBody, cell.content, textDefaults(ctx), false);
  const properties = find(tc, "a:tcPr")!;
  clear(properties);
  if (margin !== null)
    MARGIN_NAMES.forEach((name, index) =>
      properties.setAttribute(name, xmlValue(emu(margin[index]!))),
    );
  properties.setAttribute("anchor", lookup(ANCHOR, truthy(vAlignment) ? vAlignment : "top") ?? "t");
  for (const [side, tag] of SIDES) {
    const [width, stroke] = borders[side];
    const line = sub(properties, tag, { w: emu(width), cmpd: "sng" });
    if (width <= 0) sub(line, "a:noFill");
    else line.appendChild(fillElement(tc.ownerDocument!, stroke));
  }
  const fill = paint(ctx, "fill");
  if (fill !== null) properties.appendChild(fillElement(tc.ownerDocument!, fill));
}
