import { cellsOf, refOf, textKey, typedKey } from "./address.js";
import { rowOp, rowsOf, select } from "./canvas.js";
import { act, opFor, pend, rawOf } from "./doc.js";
import { copy, isObj, same, without } from "./dom.js";
import { say } from "./notice.ts";

export type Step = "add" | "del" | "move";
type More = { readonly value?: unknown; readonly to?: number };
type Pending = { readonly cell: readonly [number, number] | null; readonly value: unknown };
const typed = (node: Element, cell?: Pending["cell"]): Pending | undefined =>
  (pend as Record<string, Pending>)[typedKey({ ...refOf(node), cell })];

export function parasOf(node: Element): unknown[] {
  const raw = rawOf(node) ?? {},
    value = typed(node)?.value ?? raw[textKey(raw)!];
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value.split("\n").map(text => ({ text }));
  return value == null ? [] : [value];
}
export function paraStep(node: Element, step: Step, at: number, more: More = {}): void {
  if (step === "del" && parasOf(node).length < 2)
    return say("只剩一段了。要删整块，选中它按 Delete");
  act([opFor(node, `para-${step}`, { at, ...more })]);
  select([node]);
}

export function tableRows(node: Element): unknown[] {
  return rowsOf(rawOf(node) ?? {}).map((row: unknown, r: number) => {
    const fresh = copy(row),
      cells: unknown[] = cellsOf(fresh) ?? [];
    cells.forEach((_, c) => {
      const mine = typed(node, [r, c]);
      if (mine) cells[c] = mine.value;
    });
    return fresh;
  });
}
export const rowStep = (node: Element, step: Step, at: number, more: More = {}): void =>
  rowOp(node, `row-${step}`, at, more);
export function lastBodyRow(node: Element): number {
  const rows = tableRows(node),
    [last, before] = [rows.at(-1), rows.at(-2)];
  const look = (row: unknown) => (isObj(row) ? without(row, ["tr"]) : {}),
    style = (rawOf(node) ?? {}).table_style;
  const total =
    (isObj(style) && isObj((style as Record<string, unknown>).last_row)) ||
    (Object.keys(look(last)).length && !same(look(last), look(before)));
  return rows.length - (rows.length > 2 && total ? 2 : 1);
}
