import { type Cell, tableGrid } from "../../pptx/blocks/table.ts";
import {
  type Context,
  get,
  margin as marginOf,
  OOXML_DEFAULT_MARGIN,
  paint,
  textDefaults,
} from "../../pptx/context.ts";
import { lookup, truthy } from "../../python.ts";
import type { Block } from "../../pptx/schema.ts";
import type { Side } from "../../pptx/table-style.ts";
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

export function renderTable(block: Block, ctx: Context, web: Web): Part | null {
  const grid = tableGrid(block, ctx);
  if (grid === null) return null;
  const { bbox, widths, heights, owners } = grid;
  const body = owners.map((cells, row) => {
    const shown = cells.map((cell, column) => {
      if (!cell) return "<td></td>";
      return cell.row === row && cell.column === column ? cellHtml(cell, web) : "";
    });
    return `<tr style="height:${px(heights[row]!)}">${shown.join("")}</tr>`;
  });
  const columns = widths.map(width => `<col style="width:${px(width)}">`).join("");
  const total = widths.reduce((sum, width) => sum + width, 0);
  return {
    rect: bbox,
    inner: `<table class="t" style="width:${px(total)}"><colgroup>${columns}</colgroup>${body.join("")}</table>`,
  };
}

const strokeCss = (stroke: Paint) => colorCss(isGradient(stroke) ? stroke.stops[0]! : stroke);

function cellHtml(cell: Cell, web: Web): string {
  const { row, column, rowSpan, columnSpan, content, ctx, borders } = cell;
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
  const text = paragraphsHtml(content, textDefaults(ctx), web.look);
  return `<td${spans} style="${escapeHtml(css.join(";"))}"><div class="cell" data-cell="${row},${column}">${text}</div></td>`;
}
