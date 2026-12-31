import type { Json, Raw } from "../deck.ts";
import { colorIn, inkOf } from "./color.ts";
import type { Matrix, Pose } from "./matrix.ts";
import { type Env, HALF, type Line, type Part, placed, px, regionOf, three } from "./parts.ts";
import type { Node, Rect } from "./seen.ts";
import { inside, type Passage, textPart } from "./text.ts";

const SIDES = ["left", "right", "top", "bottom"] as const,
  STANDS: Readonly<Record<string, string>> = { middle: "center", bottom: "bottom" };

const edges = (values: readonly number[]): number[] =>
  values.toSorted((a, b) => a - b).filter((v, k, all) => !k || v - all[k - 1]! > 1);
const indexOf = (list: readonly number[], v: number) => list.findIndex(x => Math.abs(x - v) <= 1);

function rowsOf(table: Node): Node[] {
  return table.kids.flatMap(kid =>
    kid.tag === "tr" ? [kid] : /^t(head|body|foot)$/.test(kid.tag) ? rowsOf(kid) : [],
  );
}

export function tablePart(
  env: Env,
  table: Node,
  passages: readonly Passage[],
  m: Matrix,
  pose: Pose,
  opacityOf: (node: Node) => number,
  plain: (node: Node) => boolean,
): Part | null {
  const rows = rowsOf(table).filter(r => r.laid),
    cells = rows.flatMap(row =>
      row.kids
        .filter(c => (c.tag === "td" || c.tag === "th") && c.laid)
        .map(cell => ({ row, cell })),
    );
  if (!cells.length || pose.turn) return null;
  const u = HALF * pose.scale,
    xs = edges(
      cells.flatMap(({ cell }) => [cell.laid!.rect[0], cell.laid!.rect[0] + cell.laid!.rect[2]]),
    ),
    ys = edges(
      cells.flatMap(({ cell }) => [cell.laid!.rect[1], cell.laid!.rect[1] + cell.laid!.rect[3]]),
    );
  const collapsed = table.laid!.style["border-collapse"] === "collapse",
    lines: Line[] = [],
    grid: (Raw | null)[][] = ys.slice(1).map(() => xs.slice(1).map(() => null));
  for (const { row, cell } of cells) {
    const { rect, style } = cell.laid!,
      [c, r] = [indexOf(xs, rect[0]), indexOf(ys, rect[1])],
      [toC, toR] = [indexOf(xs, rect[0] + rect[2]), indexOf(ys, rect[1] + rect[3])];
    if (toC <= c || toR <= r || grid[r]![c]) return null;
    const own = passages.filter(p => inside(p.node, cell));
    if (
      own.some(p => p.broken || p.pseudo) ||
      cell.pseudos.some(p => p.kind !== "marker" && !p.bits.length) ||
      !cell.kids.every(function clear(kid: Node): boolean {
        return (
          !/^(img|svg|video|canvas|table|input)$/.test(kid.tag) &&
          plain(kid) &&
          kid.kids.every(clear)
        );
      })
    )
      return null;
    const parts = own.flatMap(p => textPart(env, p, m, pose, opacityOf, "", new Map()));
    lines.push(...parts.flatMap(p => p.lines));
    const back = [style, row.laid!.style, row.parent!.laid?.style]
      .map(s => s && colorIn(s["background-color"]!))
      .find(color => color && color[3] > 0);
    if ([style, row.laid!.style].some(s => s["background-image"] !== "none")) return null;
    const borders = SIDES.map(side => {
        const kind = style[`border-${side}-style`]!,
          width = ["none", "hidden"].includes(kind) ? 0 : px(style[`border-${side}-width`]);
        return { side, width, color: colorIn(style[`border-${side}-color`]!) };
      }),
      drawn = borders.filter(b => b.width && b.color && b.color[3] > 0),
      widest = drawn.toSorted((a, b) => b.width - a.width)[0];
    const pad = SIDES.map(side => {
      const width = borders.find(b => b.side === side)!.width;
      return three((px(style[`padding-${side}`]) + (collapsed ? width / 2 : width)) * u);
    });
    const paras = parts.flatMap(p => p.block.tbox as Json[]);
    grid[r]![c] = {
      ...(paras.length ? { text: paras } : { text: "" }),
      margin: pad,
      v_alignment: STANDS[style["vertical-align"]!] ?? "top",
      ...(toC - c > 1 ? { colspan: toC - c } : {}),
      ...(toR - r > 1 ? { rowspan: toR - r } : {}),
      ...(back ? { fill: inkOf(back, env.names, opacityOf(cell)) } : {}),
      ...(widest
        ? {
            stroke: inkOf(widest.color!, env.names, opacityOf(cell)),
            ...Object.fromEntries(drawn.map(b => [`bw_${b.side}`, three(b.width * u)])),
          }
        : {}),
    };
    for (let y = r; y < toR; y++)
      for (let x = c; x < toC; x++) if (y !== r || x !== c) grid[y]![x] = { merged: true };
  }
  const box: Rect = [xs[0]!, ys[0]!, xs.at(-1)! - xs[0]!, ys.at(-1)! - ys[0]!],
    steps = (list: readonly number[]) => list.slice(1).map((v, k) => three((v - list[k]!) * u));
  return {
    node: table,
    role: "table",
    order: Math.max(...cells.map(({ cell }) => cell.laid!.order)),
    block: {
      table: grid.map(row => ({ tr: row.map(cell => cell ?? "") })),
      col_widths: steps(xs),
      row_heights: steps(ys),
    },
    ...placed(m, pose, box),
    region: regionOf(m, box, 2),
    scale: pose.scale,
    lines,
    notes: [],
    drawn: null,
    ramp: null,
    pseudo: null,
    web: null,
  };
}
