import type { Element } from "@xmldom/xmldom";
import { isDeepStrictEqual } from "node:util";
import { type Draft, type Fill, type FontRef, isBlank, label, lose, number, paragraphsIn, placed, type Reader, readFill, ROOT, type Scope, sharedIndent, strokeOf, styleEntry, toneIn, Unreadable, unreadStroke, warnOnce } from "./layer.ts";
import { elements, EMU_PER_PT, find, findAll, make, sub, type Tag } from "./oxml.ts";
import { REL } from "./package.ts";
import type { Block, Json, JsonObject } from "./schema.ts";
import { tidyProps, tidyText } from "./tidy.ts";
import { CELL_LINE, FILL_NAMES, TABLE, unread, unreadFill } from "./unread.ts";

type Side = "left" | "right" | "top" | "bottom";
type Span = Readonly<{ top: number; bottom: number; left: number; right: number }>;
type Region = Readonly<{ style: Element; span: Span }>;
type Line = Readonly<{ width: number; stroke: Json; dashed: boolean }>;

const SIDES: readonly (readonly [side: Side, own: Tag, inside: Tag])[] = [
  ["left", "a:lnL", "a:insideV"],
  ["right", "a:lnR", "a:insideV"],
  ["top", "a:lnT", "a:insideH"],
  ["bottom", "a:lnB", "a:insideH"],
];
const ANCHOR: Readonly<Record<string, string>> = { ctr: "center", b: "bottom" };
const LEVELS = 9;
const SHARED = ["fill", "st", "alignment", "line_spacing", "char_spacing", "v_alignment", "margin", "stroke", "bw_left", "bw_right", "bw_top", "bw_bottom"] as const;

const on = (element: Element | undefined, name: string) => ["1", "true", "on"].includes(element?.getAttribute(name) ?? "");
const round = (value: number) => Math.round(value * 100) / 100;

export function readTable(frame: Element, table: Element, scope: Scope, reader: Reader): Block[] {
  if (scope.frame !== ROOT) throw new Unreadable("组里的表格");
  const at = placed(find(frame, "p:xfrm"), scope.frame);
  const grid = find(table, "a:tblGrid");
  const columns = grid ? findAll(grid, "a:gridCol") : [], rows = findAll(table, "a:tr");
  if (!at || !columns.length || !rows.length) throw new Unreadable("空的表格");
  const where = label(frame, scope);
  lose(reader, where, unread([table], TABLE));
  const regions = regionsOf(table, rows.length, columns.length, reader, where);
  const cells = rows.map((row, r) => findAll(row, "a:tc").map((cell, c): JsonObject => {
    if (on(cell, "hMerge") || on(cell, "vMerge")) return { merged: true };
    const [across, down] = [number(cell, "gridSpan", 1), number(cell, "rowSpan", 1)];
    const span = { top: r, bottom: r + down - 1, left: c, right: c + across - 1 };
    const inside = regions.filter(({ span: { top, bottom, left, right } }) => r >= top && r <= bottom && c >= left && c <= right);
    return { ...cellOf(cell, span, inside, scope, reader, where), ...(across > 1 ? { colspan: across } : {}), ...(down > 1 ? { rowspan: down } : {}) };
  }));
  const lines = cells.map(row => {
    const { shared, rest } = lift(row);
    return { tr: rest.map(plainCell), ...shared };
  });
  const { shared, rest } = lift(lines);
  const widths = columns.map(column => round(number(column, "w") * scope.frame.sx)), heights = rows.map(row => round(number(row, "h") * scope.frame.sy));
  const total = (sizes: readonly number[]) => sizes.reduce((sum, size) => sum + size, 0);
  return [{ table: rest.map(row => (Object.keys(row).length === 1 ? row.tr! : row)), bbox: [at.box[0], at.box[1], total(widths), total(heights)], col_widths: widths, row_heights: heights, ...shared }];
}

function lift(nodes: readonly JsonObject[]): Readonly<{ shared: JsonObject; rest: JsonObject[] }> {
  const real = nodes.filter(node => !node.merged);
  const keys = SHARED.filter(key => real.length && real.every(node => node[key] !== undefined && isDeepStrictEqual(node[key], real[0]![key])));
  const shared = Object.fromEntries(keys.map(key => [key, real[0]![key]!]));
  return { shared, rest: nodes.map(node => Object.fromEntries(Object.entries(node).filter(([key]) => !(key in shared)))) };
}

function plainCell(cell: JsonObject): Json {
  return Object.keys(cell).length === 1 && typeof cell.text === "string" ? cell.text : cell;
}

function cellOf(cell: Element, span: Span, regions: readonly Region[], scope: Scope, reader: Reader, where: string): JsonObject {
  const properties = find(cell, "a:tcPr");
  return { ...textOf(cell, properties, regions, scope, reader, where), ...fillOf(properties, regions, reader, where), ...bordersOf(properties, span, regions, reader, where) };
}

function textOf(cell: Element, properties: Element | undefined, regions: readonly Region[], scope: Scope, reader: Reader, where: string): JsonObject {
  const styles = regions.flatMap(({ style }) => find(style, "a:tcTxStyle") ?? []);
  const reference = styles.map(style => find(style, "a:fontRef")).find(Boolean);
  const fontRef: FontRef = styles.length ? { slot: reference?.getAttribute("idx") ?? "none", tone: styles.map(style => toneIn(style, reader, undefined)).find(Boolean) ?? null } : null;
  const flags = Object.fromEntries((["b", "i"] as const).map(name => [name, styles.map(style => style.getAttribute(name)).find(value => value === "on" || value === "off") === "on" ? 1 : 0]));
  const body = find(cell, "a:txBody");
  const paragraphs: Draft[] = body ? paragraphsIn(body, fontRef, scope, { ...reader, textStyles: [levels(cell, flags), ...reader.textStyles] }, where) : [];
  const inset = sharedIndent(paragraphs, reader, where) / EMU_PER_PT;
  if (properties?.getAttribute("vert") && properties.getAttribute("vert") !== "horz") warnOnce(reader, `${where}有竖排的格，搬成了横排`);
  const sides = ["marL", "marR", "marT", "marB"].map((name, k) => round(number(properties, name, k < 2 ? 91440 : 45720) / EMU_PER_PT));
  const box = tidyProps({ v_alignment: ANCHOR[properties?.getAttribute("anchor") ?? ""] ?? "top", margin: [sides[0]! + inset, ...sides.slice(1)] });
  if (isBlank(paragraphs)) return { text: "", ...(paragraphs[0] ? { st: paragraphs[0].st! } : {}), ...box };
  const { content, props } = tidyText(paragraphs, false);
  const only = content as JsonObject;
  return { ...(typeof content === "string" ? { text: content } : Object.keys(only).length === 1 && only.runs ? { runs: only.runs } : { text: Array.isArray(content) ? content : [content] }), ...props, ...box };
}

function levels(cell: Element, flags: Readonly<Record<string, number>>): Element {
  const list = make(cell.ownerDocument!, "a:lstStyle");
  for (let index = 1; index <= LEVELS; index += 1) sub(sub(list, `a:lvl${index}pPr`), "a:defRPr", flags);
  return list;
}

function fillOf(properties: Element | undefined, regions: readonly Region[], reader: Reader, where: string): JsonObject {
  const own = properties && elements(properties).find(node => FILL_NAMES.has(node.localName ?? ""));
  lose(reader, where, unreadFill(own));
  const fill = own ? readFill(own, reader, undefined) : regions.map(({ style }) => styleFill(style, reader)).find(found => found !== undefined);
  if (fill?.kind === "paint") return { fill: fill.paint };
  if (fill?.kind === "image" || fill?.kind === "unsupported") warnOnce(reader, `${where}有格用${fill.kind === "image" ? "图片填充" : fill.what}，填充没搬`);
  return {};
}

function styleFill(style: Element, reader: Reader): Fill | undefined {
  const look = find(style, "a:tcStyle");
  const holder = look && find(look, "a:fill"), reference = look && find(look, "a:fillRef");
  const [own] = holder ? elements(holder) : [];
  if (own) return readFill(own, reader, undefined);
  const entry = reference && styleEntry(reader, "a:fillStyleLst", number(reference, "idx"));
  return entry && readFill(entry, reader, toneIn(reference!, reader, undefined));
}

function bordersOf(properties: Element | undefined, span: Span, regions: readonly Region[], reader: Reader, where: string): JsonObject {
  const lines = SIDES.flatMap(([side, tag, inside]) => {
    const own = properties && find(properties, tag);
    lose(reader, where, unreadStroke(own, undefined, reader, CELL_LINE));
    const line = own && elements(own).some(node => FILL_NAMES.has(node.localName ?? "")) ? lineIn(own, undefined, reader) : regions.map(region => regionLine(region, side, inside, span, reader)).find(found => found !== undefined);
    return line ? [[side, line] as const] : [];
  });
  if (!lines.length) return {};
  const [, main] = lines.reduce((best, item) => (item[1].width > best[1].width ? item : best));
  if (lines.some(([, line]) => line.stroke !== main.stroke)) warnOnce(reader, `${where}有格的几条边线颜色不一样，一格只能有一种，用了最粗那条的`);
  if (lines.some(([, line]) => line.dashed)) warnOnce(reader, `${where}的格线是虚线，搬成了实线`);
  return { stroke: main.stroke, ...Object.fromEntries(lines.map(([side, { width }]) => [`bw_${side}`, width])) };
}

function lineIn(own: Element | undefined, reference: Element | undefined, reader: Reader): Line | null {
  const { stroke, line_width: width, dash } = strokeOf(own, reference, reader);
  return stroke === undefined ? null : { stroke, width: Number(width), dashed: dash !== undefined };
}

function regionLine({ style, span: region }: Region, side: Side, inside: Tag, span: Span, reader: Reader): Line | null | undefined {
  const look = find(style, "a:tcStyle"), borders = look && find(look, "a:tcBdr");
  const holder = borders && find(borders, span[side] === region[side] ? `a:${side}` : inside);
  return holder && lineIn(find(holder, "a:ln"), find(holder, "a:lnRef"), reader);
}

function regionsOf(table: Element, rows: number, columns: number, reader: Reader, where: string): Region[] {
  const properties = find(table, "a:tblPr");
  const id = properties && find(properties, "a:tableStyleId")?.textContent?.trim();
  if (!id) return [];
  const { pkg, part } = reader.presentation;
  const [styles] = pkg.related(part, REL.tableStyles);
  const style = styles && findAll(pkg.xml(styles).documentElement!, "a:tblStyle").find(item => item.getAttribute("styleId") === id);
  if (!style) {
    warnOnce(reader, `${where}用的表格样式没有写在文件里，样式里的底色、边线和粗体没搬`);
    return [];
  }
  const all: Span = { top: 0, bottom: rows - 1, left: 0, right: columns - 1 };
  const [firstRow, lastRow, firstCol, lastCol, bandRow, bandCol] = ["firstRow", "lastRow", "firstCol", "lastCol", "bandRow", "bandCol"].map(name => on(properties, name));
  const row = (index: number): Span => ({ ...all, top: index, bottom: index }), column = (index: number): Span => ({ ...all, left: index, right: index });
  const between = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, k) => [from + k, k % 2 ? 2 : 1] as const);
  const spans: [name: string, span: Span][] = [
    ...(firstRow && firstCol ? [["nwCell", { top: 0, bottom: 0, left: 0, right: 0 }] as [string, Span]] : []),
    ...(firstRow && lastCol ? [["neCell", { top: 0, bottom: 0, left: columns - 1, right: columns - 1 }] as [string, Span]] : []),
    ...(lastRow && firstCol ? [["swCell", { top: rows - 1, bottom: rows - 1, left: 0, right: 0 }] as [string, Span]] : []),
    ...(lastRow && lastCol ? [["seCell", { top: rows - 1, bottom: rows - 1, left: columns - 1, right: columns - 1 }] as [string, Span]] : []),
    ...(firstRow ? [["firstRow", row(0)] as [string, Span]] : []),
    ...(lastRow ? [["lastRow", row(rows - 1)] as [string, Span]] : []),
    ...(firstCol ? [["firstCol", column(0)] as [string, Span]] : []),
    ...(lastCol ? [["lastCol", column(columns - 1)] as [string, Span]] : []),
    ...(bandCol ? between(firstCol ? 1 : 0, lastCol ? columns - 1 : columns).map(([index, turn]): [string, Span] => [`band${turn}V`, column(index)]) : []),
    ...(bandRow ? between(firstRow ? 1 : 0, lastRow ? rows - 1 : rows).map(([index, turn]): [string, Span] => [`band${turn}H`, row(index)]) : []),
    ["wholeTbl", all],
  ];
  return spans.flatMap(([name, span]) => {
    const part = find(style, `a:${name}` as Tag);
    return part ? [{ style: part, span }] : [];
  });
}
