import { type Borders, bordersOf, cellContext, checkStyle } from "../../pptx/blocks/table.ts";
import {
  type Context,
  get,
  margin as marginOf,
  OOXML_DEFAULT_MARGIN,
  paint,
  resolveBbox,
  textDefaults,
  warn,
} from "../../pptx/context.ts";
import { item, iterate, len, lookup, toInt, truthy } from "../../python.ts";
import { type Block, isObject, type Json, type JsonObject } from "../../pptx/schema.ts";
import { regionsAt, type Side } from "../../pptx/table-style.ts";
import type { Part, Web } from "./blocks.ts";
import { colorCss, escapeHtml, paintCss, px } from "./paint.ts";
import { paragraphsHtml } from "./text.ts";
import { isGradient, type Paint } from "../../pptx/color.ts";

const SIDES = ["left", "right", "top", "bottom"] as const;
const ANCHOR: Readonly<Record<string, string>> = {
  top: "top",
  center: "middle",
  middle: "middle",
  bottom: "bottom",
};

function isNumber(value: Json | undefined): value is number | boolean {
  return typeof value === "number" || typeof value === "boolean";
}

function sizes(block: Block, name: string, count: number, whole: number): number[] {
  const given = block[name] ?? null;
  if (Array.isArray(given) && given.length === count && given.every(isNumber))
    return given.map(Number);
  return Array.from({ length: count }, () => whole / count);
}

function content(value: Json): Json {
  if (!isObject(value)) return value;
  if (Object.hasOwn(value, "runs")) return { runs: value.runs! };
  return Object.hasOwn(value, "text") ? value.text! : "";
}

function span(node: JsonObject, name: string): number {
  return Number(Object.hasOwn(node, name) ? toInt(node[name]!) : 1n);
}

export function renderTable(block: Block, ctx: Context, web: Web): Part | null {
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
  const columnCount = rows.reduce((most, [cells]) => Math.max(most, len(cells)), 0);
  if (!rows.length || !columnCount) {
    warn(ctx, "table has no cells; skipped");
    return null;
  }
  const widths = sizes(block, "col_widths", columnCount, bbox[2]);
  const heights = sizes(block, "row_heights", rows.length, bbox[3]);
  checkStyle(block, ctx);
  const covered = new Set<string>();
  const body = rows.map(([values, rowNode], rowIndex) => {
    const cells: string[] = [];
    for (let column = 0; column < columnCount; column += 1) {
      if (covered.has(`${rowIndex},${column}`)) continue;
      const value = column < len(values) ? item(values, column) : "";
      const node: JsonObject = isObject(value) ? value : {};
      if (truthy(node.merged)) {
        cells.push("<td></td>");
        continue;
      }
      const regions = regionsAt(block.table_style, rows.length, columnCount, rowIndex, column),
        own = [block, rowNode, node];
      const cellCtx = cellContext(ctx, regions, own, `${ctx.path}/table/${rowIndex}/tr/${column}`);
      let [rowSpan, columnSpan] = [span(node, "rowspan"), span(node, "colspan")];
      if (rowIndex + rowSpan > rows.length || column + columnSpan > columnCount) {
        warn(cellCtx, "rowspan/colspan reaches outside the table; the cell was left unmerged");
        [rowSpan, columnSpan] = [1, 1];
      }
      for (let r = 0; r < rowSpan; r += 1)
        for (let c = 0; c < columnSpan; c += 1)
          if (r || c) covered.add(`${rowIndex + r},${column + c}`);
      const borders = bordersOf(cellCtx, regions, own, {
        top: rowIndex,
        bottom: rowIndex + rowSpan - 1,
        left: column,
        right: column + columnSpan - 1,
      });
      cells.push(
        cellHtml(cellCtx, value, borders, rowSpan, columnSpan, web, `${rowIndex},${column}`),
      );
    }
    return `<tr style="height:${px(heights[rowIndex]!)}">${cells.join("")}</tr>`;
  });
  const columns = widths.map(width => `<col style="width:${px(width)}">`).join("");
  const total = widths.reduce((sum, width) => sum + width, 0);
  return {
    rect: bbox,
    inner: `<table class="t" style="width:${px(total)}"><colgroup>${columns}</colgroup>${body.join("")}</table>`,
  };
}

const strokeCss = (stroke: Paint) => colorCss(isGradient(stroke) ? stroke.stops[0]! : stroke);

function cellHtml(
  ctx: Context,
  value: Json,
  borders: Borders,
  rowSpan: number,
  columnSpan: number,
  web: Web,
  at: string,
): string {
  const [l, r, t, b] = marginOf(ctx) ?? OOXML_DEFAULT_MARGIN;
  const anchor = get(ctx, "v_alignment");
  const css = SIDES.map(side => {
    const [width, stroke] = borders[side];
    return width > 0
      ? `border-${side}:${px(width)} solid ${strokeCss(stroke)}`
      : `border-${side}:none`;
  });
  const inside = (margin: number, side: Side) => px(Math.max(0, margin - borders[side][0] / 2));
  css.push(
    `padding:${inside(t, "top")} ${inside(r, "right")} ${inside(b, "bottom")} ${inside(l, "left")}`,
    `vertical-align:${lookup(ANCHOR, truthy(anchor) ? anchor : "top") ?? "top"}`,
  );
  const fill = paint(ctx, "fill");
  if (fill !== null) css.push(`background:${paintCss(fill, ctx.env.scheme)}`);
  const spans =
    (rowSpan > 1 ? ` rowspan="${rowSpan}"` : "") +
    (columnSpan > 1 ? ` colspan="${columnSpan}"` : "");
  const text = paragraphsHtml(content(value), textDefaults(ctx), web.look);
  return `<td${spans} style="${escapeHtml(css.join(";"))}"><div class="cell" data-cell="${at}">${text}</div></td>`;
}
