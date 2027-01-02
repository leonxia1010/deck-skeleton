import { label, ROUND } from "../../pptx/chart-data.ts";
import {
  type ChartEdit,
  chartIn,
  type Edge,
  type Kind,
  KINDS,
  labelled,
  readChart,
  unitIn,
  type View,
  whyCut,
  whyNotChart,
} from "../chart-edit.ts";
import { refKey, refOf } from "./address.js";
import { act, opFor, rawOf, whenDrawn } from "./doc.js";
import { el, keep } from "./dom.js";
import { action } from "./fields.ts";
import { icon } from "./icons.ts";
import {
  choice,
  draw,
  part,
  redrawing,
  row,
  section,
  segment,
  undoneFrom,
  wired,
} from "./props.ts";

type Block = HTMLElement;
type Refused = { readonly block: string; readonly field: string; readonly edit: ChartEdit };
let refused: Refused | null = null;

const fieldAt = (row: number, column: number) => `chart ${row},${column}`;
const keyOf = (node: Block) => refKey(refOf(node));
const chartOf = (node: Block) => chartIn(rawOf(node));
export const chartOpens = (node: Block): boolean => readChart(chartOf(node)) !== null;

function put(node: Block, field: string, edit: ChartEdit): boolean {
  const why = whyNotChart(chartOf(node), edit);
  refused = why ? { block: keyOf(node), field, edit } : null;
  if (why) draw();
  else act([opFor(node, "chart", edit)]);
  return !why;
}
function pressed(run: () => void): void {
  const before = refused;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (refused === before) run();
}
const wrong = (node: Block, field: string): Node[] => {
  const why =
    refused?.block === keyOf(node) && refused.field === field
      ? whyNotChart(chartOf(node), refused.edit)
      : null;
  if (!why) return [];
  const said = el("p", "fe-wrong", why);
  said.setAttribute("role", "alert");
  return [said];
};

function typed(
  node: Block,
  field: string,
  name: string,
  value: string,
  edit: (text: string) => ChartEdit,
): HTMLInputElement {
  const input = wired(el("input") as HTMLInputElement, field, value, input => {
    input.onfocus = () => input.select();
    input.onchange = () => {
      const { value } = input,
        { was } = input.dataset;
      if (redrawing || value === was) return;
      input.value = was!;
      if (put(node, field, edit(value))) input.value = value;
    };
    input.onkeydown = e => {
      if (e.key === "Enter" && !e.isComposing) input.blur();
      else undoneFrom(input, e);
    };
  });
  input.setAttribute("aria-label", name);
  return input;
}
function added(node: Block, edit: ChartEdit, field: string): void {
  pressed(() => {
    if (put(node, field, edit))
      whenDrawn(() => document.querySelector<HTMLElement>(`#rv [data-field="${field}"]`)?.focus());
  });
}
const numberIn = (text: string) =>
  text.trim() === "" ? null : Number.isFinite(+text) ? +text : text.trim();

function grid(node: Block, { kind, header, rows, drawn }: View): HTMLElement {
  const several = kind !== "pie",
    bin = (name: string, edit: ChartEdit) =>
      keep(
        action(
          icon("bin"),
          () => pressed(() => void put(node, fieldAt(0, 0), edit)),
          name,
          "fe-square",
        ),
      );
  const heads = drawn.map(({ name, column }) =>
    part(
      "span",
      "fe-chart-name",
      typed(node, fieldAt(0, column), `第 ${column} 组数的名字`, name, value => ({
        key: "cell",
        cell: [0, column],
        value,
      })),
      ...(several && drawn.length > 1
        ? [bin(`删掉「${name}」这组数`, { key: "series-del", at: column })]
        : []),
    ),
  );
  const lines = rows.flatMap((cells, k) => {
    const at = k + 1,
      name = label(cells[0] ?? "");
    const values = drawn.map(group => {
      const value = cells[group.column],
        input = typed(
          node,
          fieldAt(at, group.column),
          `${name}，${group.name}`,
          typeof value === "number" ? `${value}` : "",
          text => ({ key: "cell", cell: [at, group.column], value: numberIn(text) }),
        );
      input.inputMode = "decimal";
      return input;
    });
    return [
      part(
        "div",
        "fe-chart-row",
        typed(node, fieldAt(at, 0), `第 ${at} 个类别的名字`, name, value => ({
          key: "cell",
          cell: [at, 0],
          value,
        })),
        ...values,
        part(
          "span",
          "fe-chart-end",
          ...(rows.length > 1 ? [bin(`删掉类别「${name}」`, { key: "category-del", at })] : []),
        ),
      ),
      ...[0, ...drawn.map(({ column }) => column)].flatMap(column =>
        wrong(node, fieldAt(at, column)),
      ),
    ];
  });
  return part(
    "div",
    "fe-chart-grid",
    part(
      "div",
      "fe-chart-row",
      el("span", "fe-chart-corner", header[0]),
      ...heads,
      part(
        "span",
        "fe-chart-end",
        ...(several
          ? [
              keep(
                action(
                  icon("plus"),
                  () => added(node, { key: "series-add" }, fieldAt(0, header.length)),
                  "加一组数",
                  "fe-square",
                ),
              ),
            ]
          : []),
      ),
    ),
    ...[0, ...drawn.map(({ column }) => column)].flatMap(column => wrong(node, fieldAt(0, column))),
    ...lines,
  );
}

function scaleOf(node: Block, view: View): HTMLElement[] {
  if (ROUND.has(view.kind)) return [];
  const end = (edge: Edge, name: string, before: string) => {
    const now = view.limits[edge],
      input = typed(node, `chart ${edge}`, name, now === null ? "" : `${now}`, text => ({
        key: "axis",
        edge,
        value: numberIn(text),
      }));
    input.placeholder = "自动";
    input.inputMode = "decimal";
    return part("label", "fe-field", el("em", "", before), input);
  };
  const why = [...wrong(node, "chart min"), ...wrong(node, "chart max")],
    cut = why.length ? null : whyCut(view);
  return [
    row(
      "刻度",
      part("div", "fe-two", end("min", "刻度的最小值", "从"), end("max", "刻度的最大值", "到")),
    ),
    ...why,
    ...(cut ? [el("p", "fe-wrong", cut)] : []),
  ];
}

export function chartFacts(node: Block): HTMLElement[] {
  const view = readChart(chartOf(node));
  if (!view) return [];
  const unit = unitIn(view),
    on = labelled(view),
    marks = el("button", `fe-b fe-switch${on ? " on" : ""}`) as HTMLButtonElement;
  const measure = typed(node, "chart unit", "单位", unit ?? "", value => ({
    key: "unit",
    value: value.trim() ? value : "",
  }));
  measure.placeholder = unit === null ? "几组数不一样" : "没有";
  marks.type = "button";
  marks.title = on ? "不标数" : "在图上标出每个数";
  marks.onclick = () =>
    pressed(() => void put(node, "chart labels", { key: "labels", value: !on }));
  const kinds = Object.entries(KINDS).map(([kind, name]) => {
    const button = choice(null, name, kind === view.kind, () =>
      pressed(() => void put(node, "chart type", { key: "type", value: kind as Kind })),
    );
    button.textContent = name.slice(0, 2);
    return button;
  });
  return [
    section("图表", [
      row("类型", segment(...kinds)),
      ...wrong(node, "chart type"),
      row("单位", part("label", "fe-field", measure)),
      ...wrong(node, "chart unit"),
      ...scaleOf(node, view),
      row("标数", marks),
    ]),
    section(
      "数据",
      [grid(node, view)],
      keep(
        action(
          icon("plus"),
          () => added(node, { key: "category-add" }, fieldAt(view.rows.length + 1, 0)),
          "加一个类别",
          "fe-square",
        ),
      ),
    ),
  ];
}
