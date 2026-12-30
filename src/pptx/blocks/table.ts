import type { Element } from "@xmldom/xmldom";
import { type Color, fillElement, type Paint, parsePaint } from "../color.ts";
import {
  type BBox,
  type Context,
  child,
  get,
  margin as marginOf,
  paint,
  resolveBbox,
  textDefaults,
  warn,
} from "../context.ts";
import { clear, emu, find, findAll, sub, type Tag, xmlValue } from "../oxml.ts";
import { addTable, COORDINATE, inRange, POSITIVE_COORDINATE } from "../presentation.ts";
import { item, iterate, len, lookup, toInt, truthy } from "../../python.ts";
import { type Block, isObject, type Json, type JsonObject } from "../schema.ts";
import { lineAt, type Region, REGIONS, regionsAt, type Side, type Span } from "../table-style.ts";
import { configureBody, writeText } from "../text.ts";
import type { ShapeTree } from "./index.ts";
import { finish } from "./shapes.ts";

type Border = readonly [width: number, stroke: Paint];
type Borders = Readonly<Record<Side, Border>>;
export type Cell = Readonly<{
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
  content: Json;
  ctx: Context;
  borders: Borders;
}>;
type Owners = readonly (readonly (Cell | undefined)[])[];
type Grid = Readonly<{
  bbox: BBox;
  widths: readonly number[];
  heights: readonly number[];
  owners: Owners;
}>;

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
const COVERED =
  'a merged cell covers this cell, so its text is not drawn; write it as {"merged": true} or make the rowspan/colspan smaller';

export function tableGrid(block: Block, ctx: Context): Grid | null {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, "table has no usable bbox; skipped");
    return null;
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
    return null;
  }
  if (ctx.grouped) {
    warn(ctx, "a table cannot be placed inside a PowerPoint group; skipped");
    return null;
  }
  const widths = sizes(block, "col_widths", columnCount, bbox[2], ctx),
    heights = sizes(block, "row_heights", rowCount, bbox[3], ctx);
  checkStyle(block, ctx);
  const owners = rows.map(() =>
    Array.from({ length: columnCount }, (): Cell | undefined => undefined),
  );
  rows.forEach(([values, rowNode], row) => {
    for (let column = 0; column < columnCount; column += 1) {
      const value = column < len(values) ? item(values, column) : "";
      const node: JsonObject = isObject(value) ? value : {};
      if (truthy(node.merged)) continue;
      const path = `${ctx.path}/table/${row}/tr/${column}`;
      if (owners[row]![column]) {
        const hidden = content(value);
        if (hidden !== null && hidden !== "") warn({ ...ctx, path }, COVERED);
        continue;
      }
      const regions = regionsAt(block.table_style, rowCount, columnCount, row, column),
        own = [block, rowNode, node];
      const cellCtx = cellContext(ctx, regions, own, path);
      const [rowSpan, columnSpan] = merge(owners, node, row, column, cellCtx);
      const cell: Cell = {
        row,
        column,
        rowSpan,
        columnSpan,
        content: content(value),
        ctx: cellCtx,
        borders: bordersOf(cellCtx, regions, own, {
          top: row,
          bottom: row + rowSpan - 1,
          left: column,
          right: column + columnSpan - 1,
        }),
      };
      for (const cells of owners.slice(row, row + rowSpan))
        cells.fill(cell, column, column + columnSpan);
    }
  });
  return { bbox, widths, heights, owners };
}

export function renderTable(shapes: ShapeTree, block: Block, ctx: Context): void {
  const grid = tableGrid(block, ctx);
  if (grid === null) return;
  const { bbox, widths, heights, owners } = grid;
  const [left, top, width, height] = bbox;
  const frame = addTable(shapes.tree, heights.length, widths.length, [
    emu(left),
    emu(top),
    emu(width),
    emu(height),
  ]);
  const table = find(find(find(frame, "a:graphic")!, "a:graphicData")!, "a:tbl")!;
  clear(find(table, "a:tblPr")!);
  const extent = find(find(frame, "p:xfrm")!, "a:ext")!;
  const gridColumns = findAll(find(table, "a:tblGrid")!, "a:gridCol");
  widths.forEach((size, index) => {
    gridColumns[index]!.setAttribute("w", inRange(BigInt(emu(size)), COORDINATE));
    extent.setAttribute("cx", inRange(total(gridColumns, "w"), POSITIVE_COORDINATE));
  });
  const tableRows = findAll(table, "a:tr");
  heights.forEach((size, index) => {
    tableRows[index]!.setAttribute("h", inRange(BigInt(emu(size)), COORDINATE));
    extent.setAttribute("cy", inRange(total(tableRows, "h"), POSITIVE_COORDINATE));
  });
  tableRows.forEach((tableRow, row) =>
    findAll(tableRow, "a:tc").forEach((tc, column) => {
      const cell = owners[row]![column];
      if (!cell) return;
      const [across, down] = [column - cell.column, row - cell.row];
      if (!down && cell.rowSpan > 1) tc.setAttribute("rowSpan", String(cell.rowSpan));
      if (!across && cell.columnSpan > 1) tc.setAttribute("gridSpan", String(cell.columnSpan));
      if (across) tc.setAttribute("hMerge", "1");
      if (down) tc.setAttribute("vMerge", "1");
      if (!across && !down) writeCell(tc, cell, sharedBorders(owners, cell));
    }),
  );
  finish(frame, block, "table", bbox, ctx, true);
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

function checkStyle(block: Block, ctx: Context): void {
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

function cellContext(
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

function bordersOf(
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
  return Math.max(1, Number(Object.hasOwn(node, name) ? toInt(node[name]!) : 1n));
}

function merge(
  owners: Owners,
  node: JsonObject,
  row: number,
  column: number,
  ctx: Context,
): readonly [number, number] {
  const [rowSpan, columnSpan] = [span(node, "rowspan"), span(node, "colspan")];
  if (row + rowSpan > owners.length || column + columnSpan > owners[row]!.length) {
    warn(ctx, "rowspan/colspan reaches outside the table; the cell was left unmerged");
    return [1, 1];
  }
  const range = owners
    .slice(row, row + rowSpan)
    .flatMap(cells => cells.slice(column, column + columnSpan));
  if (range.some(Boolean)) {
    warn(ctx, "cells could not be merged: range contains one or more merged cells");
    return [1, 1];
  }
  return [rowSpan, columnSpan];
}

function sharedBorders(owners: Owners, cell: Cell): Borders {
  const borders: Record<Side, Border> = { ...cell.borders };
  for (const [side, rowStep, columnStep, opposite] of NEIGHBOURS) {
    const reachRow = cell.row + (rowStep > 0 ? cell.rowSpan : rowStep);
    const reachColumn = cell.column + (columnStep > 0 ? cell.columnSpan : columnStep);
    const neighbour = owners[reachRow]?.[reachColumn];
    if (neighbour && neighbour.borders[opposite][0] > borders[side][0])
      borders[side] = neighbour.borders[opposite];
  }
  return borders;
}

function writeCell(tc: Element, cell: Cell, borders: Borders): void {
  const { ctx } = cell;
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
