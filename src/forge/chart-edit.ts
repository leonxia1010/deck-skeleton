import {
  type SeriesSpec,
  guessEngine,
  label,
  labelsOf,
  number,
  resolveSeries,
  ROUND,
  stacksOf,
  table,
  TYPES,
} from "../pptx/chart-data.ts";
import { PythonTypeError, str, truthy, ValueError } from "../python.ts";
import type { Json, Raw } from "./deck.ts";
import { isPercent, unitOf, withUnit } from "./number-format.ts";
import {
  CHART,
  CHART_EDGES,
  CHART_KINDS,
  CHART_TOO,
  CHART_VALUES,
  chinese,
  recorded,
} from "./recorded.ts";
import { json, leaf, object, oneOf, type Shape, type Shaped, text } from "./shape.ts";

const isIndex = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const place = leaf(
  "从 1 数的整数，表头和类别名那一列是第 0",
  (v): v is number => isIndex(v) && v > 0,
);
const EDITS = {
  "type": object({ value: oneOf(Object.keys(TYPES)) }),
  "cell": object({
    cell: leaf(
      " [行, 列]，从 0 数，第 0 行是表头",
      (v): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(isIndex),
    ),
    value: json,
  }),
  "unit": object({ value: text }),
  "labels": object({ value: oneOf([true, false]) }),
  "axis": object({ edge: oneOf(["min", "max"]), value: json }),
  "category-add": object({}),
  "category-del": object({ at: place }),
  "series-add": object({}),
  "series-del": object({ at: place }),
};
type Key = keyof typeof EDITS;
export type ChartEdit = { [K in Key]: { key: K } & Shaped<(typeof EDITS)[K]> }[Key];
const KEYS = Object.keys(EDITS) as Key[];

export function malformed(edit: Raw): string | null {
  const key = KEYS.find(k => k === edit.key);
  if (!key) return `改图表的 key 只能是 ${KEYS.join("、")}`;
  const fault = (EDITS[key] as Shape<unknown>).fault(edit);
  return fault && `改图表${fault.at}${fault.says}`;
}

export const KINDS = chinese(CHART_KINDS);
export type Kind = keyof typeof KINDS;
export type Edge = "min" | "max";
const EDGES = ["min", "max"] as const;
type End = { readonly row: number; readonly value: number };
export type View = {
  readonly kind: Kind;
  readonly header: readonly string[];
  readonly rows: readonly (readonly Json[])[];
  readonly groups: readonly SeriesSpec[];
  readonly drawn: readonly SeriesSpec[];
  readonly formatOf: (column: number) => string;
  readonly limits: Readonly<Record<Edge, number | null>>;
  readonly ends: readonly End[];
};

const isRaw = (v: Json | undefined): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const cellsIn = (row: Json): Json[] => (Array.isArray(row) ? row : ((row as Raw).tr as Json[]));
const isRow = (row: Json) => Array.isArray(row) || (isRaw(row) && Array.isArray(row.tr));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const chartIn = (block: Raw | null | undefined): Raw | null =>
  block &&
  isRaw(block.chart) &&
  (truthy(block.chart_engine) ? block.chart_engine : guessEngine(block.chart)) === "mso"
    ? block.chart
    : null;

const scaleIn = ({ axes }: Raw): Raw => (isRaw(axes) && isRaw(axes.y) ? axes.y : {});
const sharesIn = (chart: Raw, kind: string) => kind === "bar" && chart.stacked === "percent";
const exact = (value: number) => Number(value.toPrecision(12));

function endsOf(
  chart: Raw,
  kind: string,
  rows: readonly (readonly Json[])[],
  groups: readonly SeriesSpec[],
): End[] {
  if (ROUND.has(kind)) return [];
  const series = groups.map(({ column }) => ({
      values: rows.map(cells => number(cells[column] ?? null)),
    })),
    shares = sharesIn(chart, kind);
  if (!shares && !(kind === "bar" && chart.stacked === true))
    return rows.flatMap((_, row) =>
      series.flatMap(({ values }) => (values[row] === null ? [] : [{ row, value: values[row]! }])),
    );
  const stacks = stacksOf(series, rows.length, shares);
  return rows.flatMap((_, row) => {
    const tops = stacks.flatMap(bars => (bars[row] ? [exact(bars[row].to)] : []));
    return [...new Set(tops.length ? [Math.min(...tops), Math.max(...tops)] : [])].map(value => ({
      row,
      value,
    }));
  });
}

export function readChart(chart: Raw | null): View | null {
  if (!chart) return null;
  const given = chart.type === undefined ? "bar" : str(chart.type),
    kind = given === "column" ? "bar" : given;
  if (
    !Object.hasOwn(KINDS, kind) ||
    !isRaw(chart.data) ||
    !Array.isArray(chart.data.table) ||
    !chart.data.table.every(isRow)
  )
    return null;
  try {
    const [head, rows, formats] = table(chart.data),
      groups = resolveSeries(chart.series, head);
    const drawn = kind === "pie" ? groups.slice(0, 1) : groups,
      { min = null, max = null } = scaleIn(chart);
    return {
      kind: kind as Kind,
      header: head.map(label),
      rows: rows as Json[][],
      groups,
      drawn,
      formatOf: column => str(formats.get(column) ?? ""),
      limits: { min: number(min), max: number(max) },
      ends: endsOf(chart, kind, rows as Json[][], drawn),
    };
  } catch (e) {
    if (e instanceof ValueError || e instanceof PythonTypeError) return null;
    throw e;
  }
}

const codesOf = ({ formatOf }: View, { column, spec }: SeriesSpec) =>
  [formatOf(column), labelsOf(spec)?.format].filter(code => typeof code === "string");
const formatsIn = (view: View) => view.drawn.flatMap(group => codesOf(view, group));
const isRatio = (view: View, group: SeriesSpec) => codesOf(view, group).some(isPercent);
const allRatios = (view: View) => view.drawn.every(group => isRatio(view, group));
export function unitIn(view: View): string | null {
  const codes = allRatios(view)
    ? formatsIn(view).filter(isPercent)
    : view.drawn.filter(group => !isRatio(view, group)).flatMap(group => codesOf(view, group));
  const units = new Set(codes.map(unitOf));
  return units.size > 1 ? null : ([...units][0] ?? "");
}
export const labelled = ({ drawn }: View): boolean =>
  drawn.length > 0 && drawn.every(({ spec }) => labelsOf(spec) !== null);

const LONGEST_FORMAT = 255;
const nameAt = ({ rows }: View, row: number) =>
  label(rows[row]?.[0] ?? "") || `第 ${row + 1} 个类别`;

type Rule =
  | "categories"
  | "groups"
  | "nameless"
  | "twice"
  | "corner"
  | "number"
  | "negative"
  | "long"
  | "order"
  | "over"
  | "under";
type Fault = { readonly rule: Rule; readonly tag: string; readonly of: string };
const PASSED: Readonly<Record<Edge, Rule>> = { min: "under", max: "over" };
const SAYS: Readonly<Record<Rule, (of: string, view: View) => string>> = {
  categories: () => "图里至少要有一个类别。要删整张图，选中它按 Delete",
  groups: () => "图里至少要有一组数。要删整张图，选中它按 Delete",
  nameless: () => "每组数都要有名字",
  twice: of => `已经有一组数叫${of}了，换一个名字`,
  corner: of => `${of}是类别那一列的名字，这组数换一个名字`,
  number: of => `${of}不是数字。这里只填数字，单位写在「单位」里`,
  negative: (of, { kind }) => `${KINDS[kind]}画不了负数，${of}。改成 0 或正数，或者用别的图`,
  long: () => "单位太长了，写短一点",
  order: of => `刻度要从小到大写，现在${of}`,
  over: (of, { limits }) =>
    `刻度只到 ${limits.max}，画不全：${of}。填大一点，或者清空，让它按数自己定`,
  under: (of, { limits }) =>
    `刻度从 ${limits.min} 开始，画不全：${of}。填小一点，或者清空，让它按数自己定`,
};
const NAMED = 3;
function said(view: View, faults: readonly Fault[]): string | null {
  const [first] = faults,
    alike = faults.filter(({ rule }) => rule === first?.rule);
  return first
    ? SAYS[first.rule](
        alike
          .slice(0, NAMED)
          .map(({ of }) => of)
          .join("，") + (alike.length > NAMED ? `，一共 ${alike.length} 处` : ""),
        view,
      )
    : null;
}
const BROKEN = "这张图的写法有地方不对，画不出来。写成一条意见，让 AI 改好";

function faultsOf(view: View): Fault[] {
  const { kind, header, rows, groups, drawn, limits, ends } = view,
    { min, max } = limits,
    names = groups.map(({ name }) => name),
    seen = new Map<string, number>();
  const fault = (rule: Rule, of = "", key = of): Fault => {
    const count = (seen.get(`${rule} ${key}`) ?? 0) + 1;
    seen.set(`${rule} ${key}`, count);
    return { rule, tag: `${rule} ${count} ${key}`, of };
  };
  const passed = (edge: Edge, past: (value: number) => boolean) =>
    ends
      .filter(({ value }) => past(value))
      .map(({ row, value }) =>
        fault(PASSED[edge], `「${nameAt(view, row)}」是 ${value}`, `${value}`),
      );
  return [
    ...(rows.length ? [] : [fault("categories")]),
    ...(groups.length ? [] : [fault("groups")]),
    ...names.flatMap((name, k) =>
      !name.trim()
        ? [fault("nameless")]
        : names.indexOf(name) < k
          ? [fault("twice", `「${name}」`)]
          : name === header[0]
            ? [fault("corner", `「${name}」`)]
            : [],
    ),
    ...drawn.flatMap(({ column }) =>
      rows.flatMap((cells, row) => {
        const value = cells[column] ?? null;
        if (value === null) return [];
        if (typeof value !== "number") return [fault("number", `「${str(value)}」`)];
        return ROUND.has(kind) && value < 0
          ? [fault("negative", `「${nameAt(view, row)}」是 ${value}`, `${value}`)]
          : [];
      }),
    ),
    ...(formatsIn(view).some(code => code.length > LONGEST_FORMAT) ? [fault("long")] : []),
    ...(!ROUND.has(kind) && min !== null && max !== null && min >= max
      ? [fault("order", `最小值 ${min} 不比最大值 ${max} 小`, "")]
      : []),
    ...(max === null ? [] : passed("max", value => value > max)),
    ...(min === null ? [] : passed("min", value => value < min)),
  ];
}

const freshIn = (view: View, known: ReadonlySet<string>) =>
  faultsOf(view).filter(({ tag }) => !known.has(tag));
export function faultTags(chart: Raw | null): string[] {
  const view = readChart(chart);
  return view ? faultsOf(view).map(({ tag }) => tag) : [];
}
export function whyWrong(chart: Raw | null, known: ReadonlySet<string>): string | null {
  const view = readChart(chart);
  return view && said(view, freshIn(view, known));
}
const UNDRAWN: readonly Rule[] = [PASSED.max, PASSED.min, "negative"];
export function whyUndrawn(chart: Raw | null): string[] {
  const view = readChart(chart);
  return view
    ? UNDRAWN.flatMap(
        rule =>
          said(
            view,
            faultsOf(view).filter(fault => fault.rule === rule),
          ) ?? [],
      )
    : [];
}
export const whyCut = (view: View): string | null =>
  said(
    view,
    faultsOf(view).filter(({ rule }) => rule === PASSED.min || rule === PASSED.max),
  );

export function whyNotChart(chart: Raw | null, edit: ChartEdit): string | null {
  const view = readChart(chart);
  if (!view) return BROKEN;
  const { header, rows, groups } = view,
    gone = "图表里已经没有这一格了，等页面换上新内容再改";
  if (edit.key === "cell") {
    const [row, column] = edit.cell;
    if (row > rows.length || column >= header.length) return gone;
    if ((row === 0 || column === 0) && typeof edit.value !== "string") return "名字要写成一串字";
  }
  if (edit.key === "category-del" && edit.at > rows.length) return gone;
  if (edit.key === "series-del") {
    if (!groups.some(({ column }) => column === edit.at)) return gone;
    if (groups.length < 2) return SAYS.groups("", view);
  }
  if (edit.key === "unit" && edit.value.includes('"')) return "单位里不能有英文双引号";
  if (edit.key === "axis" && edit.value !== null && typeof edit.value !== "number")
    return SAYS.number(`「${str(edit.value)}」`, view);
  return whyWrong(chartAfter(chart!, edit, "zh"), new Set(faultTags(chart)));
}

const padded = (cells: readonly Json[], size: number, blank: Json): Json[] => [
  ...cells,
  ...Array<Json>(Math.max(0, size - cells.length)).fill(blank),
];
const nameOf = (item: Json) => label(isRaw(item) ? (item.value ?? "") : item);
const listed = ({ series }: Raw): Json[] | null =>
  Array.isArray(series) && series.length ? series : null;
const onItems = (chart: Raw, change: (items: Json[]) => Json[]): Raw => {
  const items = listed(chart);
  return items ? { ...chart, series: change(items) } : chart;
};
const onRows = (chart: Raw, change: (cells: Json[], row: number) => Json[]): Raw => {
  const data = chart.data as Raw;
  return {
    ...chart,
    data: {
      ...data,
      table: (data.table as Json[]).map((row, k) =>
        Array.isArray(row) ? change(row, k) : { ...(row as Raw), tr: change(cellsIn(row), k) },
      ),
    },
  };
};
const onColumns = (
  chart: Raw,
  key: "col_formats" | "col_types",
  change: (cells: Json[]) => Json[],
): Raw => {
  const data = chart.data as Raw;
  return Array.isArray(data[key])
    ? { ...chart, data: { ...data, [key]: change(data[key]) } }
    : chart;
};

function byName(chart: Raw): Raw {
  const { header, groups } = readChart(chart)!;
  const lost = new Map(
    groups
      .filter(({ name, column }) => header[column] !== name)
      .map(({ name, column }) => [column, name]),
  );
  const heads = lost.size
    ? onRows(chart, (cells, row) => (row ? cells : cells.map((cell, k) => lost.get(k) ?? cell)))
    : chart;
  return onItems(heads, items =>
    items.map((item, k) =>
      nameOf(item) === groups[k]!.name
        ? item
        : isRaw(item)
          ? { ...item, value: groups[k]!.name }
          : groups[k]!.name,
    ),
  );
}

function freeName(taken: readonly string[], name: (n: number) => string): string {
  for (let n = taken.length + 1; ; n++) if (!taken.includes(name(n))) return name(n);
}

function renamed(chart: Raw, column: number, name: string): Raw {
  const next = byName(chart),
    was = readChart(next)!.header[column];
  const put = onRows(next, (cells, row) => (row ? cells : cells.with(column, name)));
  return column
    ? onItems(put, items =>
        items.map(item =>
          nameOf(item) !== was ? item : isRaw(item) ? { ...item, value: name } : name,
        ),
      )
    : put;
}

function withoutRow(chart: Raw, row: number): Raw {
  const data = chart.data as Raw,
    gone = row - 1;
  const moved = (point: Json): Json[] =>
    !isRaw(point) || typeof point.index !== "number" || point.index < gone
      ? [point]
      : point.index === gone
        ? []
        : [{ ...point, index: point.index - 1 }];
  return onItems(
    { ...chart, data: { ...data, table: (data.table as Json[]).toSpliced(row, 1) } },
    items =>
      items.map(item =>
        isRaw(item) && Array.isArray(item.points)
          ? { ...item, points: item.points.flatMap(moved) }
          : item,
      ),
  );
}

function withRow(chart: Raw, zh: boolean): Raw {
  const { header, rows } = readChart(chart)!,
    data = chart.data as Raw,
    all = data.table as Json[],
    last = all.at(-1)!;
  const cells = [
    freeName(
      rows.map(row => label(row[0] ?? "")),
      n => (zh ? `类别 ${n}` : `Category ${n}`),
    ),
    ...Array<Json>(header.length - 1).fill(null),
  ];
  return {
    ...chart,
    data: { ...data, table: [...all, Array.isArray(last) ? cells : { tr: cells }] },
  };
}

function withoutColumn(chart: Raw, column: number): Raw {
  const next = byName(chart),
    was = readChart(next)!.header[column],
    drop = (cells: Json[]) => cells.filter((_, k) => k !== column);
  return onItems(
    onColumns(onColumns(onRows(next, drop), "col_formats", drop), "col_types", drop),
    items => items.filter(item => nameOf(item) !== was),
  );
}

function withColumn(chart: Raw, zh: boolean): Raw {
  const next = byName(chart),
    view = readChart(next)!,
    { header, drawn, formatOf } = view,
    size = header.length;
  const name = freeName(header, n => (zh ? `第 ${n - 1} 组` : `Series ${n - 1}`)),
    format = drawn[0] ? formatOf(drawn[0].column) : "",
    labels = labelled(view) ? (drawn.at(-1)!.spec.labels as Json) : null;
  const wide = onColumns(
    onRows(next, (cells, row) => [...padded(cells, size, null), row ? null : name]),
    "col_types",
    types => [...padded(types, size, "number"), "number"],
  );
  return onItems(
    onColumns(wide, "col_formats", codes => [...padded(codes, size, ""), format]),
    items => [...items, labels ? { value: name, labels } : name],
  );
}

function limited(chart: Raw, edge: Edge, value: Json): Raw {
  const { axes: _, ...bare } = chart,
    axes = isRaw(chart.axes) ? chart.axes : {},
    { y: __, ...others } = axes,
    { [edge]: ___, ...rest } = scaleIn(chart);
  const y = value === null ? rest : { ...scaleIn(chart), [edge]: value },
    next = Object.keys(y).length ? { ...axes, y } : others;
  return Object.keys(next).length ? { ...chart, axes: next } : bare;
}

function roomy(was: Raw, now: Raw): Raw {
  const fresh = freshIn(readChart(now)!, new Set(faultTags(was)));
  return EDGES.filter(edge => fresh.some(({ rule }) => rule === PASSED[edge])).reduce(
    (chart, edge) => limited(chart, edge, null),
    now,
  );
}

const hundredfold = (value: number) => Number((value * 100).toPrecision(15));
function asCounts(chart: Raw, columns: ReadonlySet<number>): Raw {
  const { limits, kind } = readChart(chart)!,
    counted = onRows(chart, (cells, row) =>
      cells.map((cell, k) =>
        row && columns.has(k) && typeof cell === "number" ? hundredfold(cell) : cell,
      ),
    );
  return sharesIn(chart, kind)
    ? counted
    : EDGES.reduce(
        (next, edge) =>
          limits[edge] === null ? next : limited(next, edge, hundredfold(limits[edge])),
        counted,
      );
}

function measured(chart: Raw, unit: string): Raw {
  const view = readChart(chart)!,
    { header, groups, formatOf } = view,
    whole = allRatios(view),
    counting = whole && !unit.startsWith("%");
  const turned = (group: SeriesSpec, code: string) =>
    isRatio(view, group) && !counting && !(whole && isPercent(code)) ? code : withUnit(code, unit);
  const now = groups
    .map(
      group =>
        [group.column, turned(group, formatOf(group.column)).replace(/^General$/, "")] as const,
    )
    .filter(([column, code]) => code !== formatOf(column));
  const base = counting
      ? asCounts(
          chart,
          new Set(groups.filter(group => isRatio(view, group)).map(({ column }) => column)),
        )
      : chart,
    data = base.data as Raw;
  const formats = Array.isArray(data.col_formats) ? data.col_formats : [];
  const put = now.length
    ? {
        ...base,
        data: {
          ...data,
          col_formats: padded(formats, header.length, "").map(
            (code, k) => now.find(([column]) => column === k)?.[1] ?? code,
          ),
        },
      }
    : base;
  return onItems(put, items =>
    items.map((item, k) =>
      isRaw(item) && isRaw(item.labels) && typeof item.labels.format === "string"
        ? { ...item, labels: { ...item.labels, format: turned(groups[k]!, item.labels.format) } }
        : item,
    ),
  );
}

function marked(chart: Raw, on: boolean): Raw {
  const turned = (item: Json): Json => {
    const spec = isRaw(item) ? item : { value: item },
      { labels, ...rest } = spec;
    if ((labelsOf(spec) !== null) === on) return item;
    if (!isRaw(labels)) return on ? { ...rest, labels: true } : rest;
    const { show: _, ...look } = labels;
    return {
      ...rest,
      labels: !on ? { ...labels, show: false } : Object.keys(look).length ? look : true,
    };
  };
  const items = listed(chart) ?? readChart(chart)!.groups.map(({ name }) => name),
    next = items.map(turned);
  return same(items, next) ? chart : { ...chart, series: next };
}

export function chartAfter(chart: Raw, edit: ChartEdit, lang: string): Raw {
  return edit.key === "axis"
    ? limited(chart, edit.edge, edit.value)
    : roomy(chart, turned(chart, edit, lang));
}

function turned(chart: Raw, edit: Exclude<ChartEdit, { key: "axis" }>, lang: string): Raw {
  const zh = lang.startsWith("zh");
  switch (edit.key) {
    case "type":
      return "type" in chart ? { ...chart, type: edit.value } : { type: edit.value, ...chart };
    case "cell": {
      const [row, column] = edit.cell;
      return row
        ? onRows(chart, (cells, k) =>
            k === row ? padded(cells, column + 1, null).with(column, edit.value) : cells,
          )
        : renamed(chart, column, str(edit.value));
    }
    case "unit":
      return measured(chart, edit.value);
    case "labels":
      return marked(chart, edit.value);
    case "category-add":
      return withRow(chart, zh);
    case "category-del":
      return withoutRow(chart, edit.at);
    case "series-add":
      return withColumn(chart, zh);
    case "series-del":
      return withoutColumn(chart, edit.at);
  }
}

export function chartWhat(was: Raw, now: Raw, edit: ChartEdit): string {
  const [old, next] = [readChart(was)!, readChart(now)!],
    limit = (value: number | null) => (value === null ? recorded(CHART_VALUES.auto) : ` ${value} `);
  const moved = (edge: Edge) => ({
    edge: recorded(CHART_EDGES[edge]),
    was: limit(old.limits[edge]),
    now: limit(next.limits[edge]).trimEnd(),
  });
  if (edit.key === "axis") return recorded(CHART.axis, moved(edit.edge));
  const freed = EDGES.filter(edge => old.limits[edge] !== null && next.limits[edge] === null)
    .map(edge => recorded(CHART_TOO.freed, moved(edge)))
    .join("");
  return whatOf(old, next, edit) + freed;
}

function whatOf(old: View, next: View, edit: Exclude<ChartEdit, { key: "axis" }>): string {
  const said = (value: Json | undefined) =>
    value == null ? recorded(CHART_VALUES.empty) : str(value);
  switch (edit.key) {
    case "type":
      return recorded(CHART.type, { kind: KINDS[next.kind] });
    case "cell": {
      const [row, column] = edit.cell;
      if (!row)
        return recorded(CHART.series, { name: old.header[column]!, to: next.header[column]! });
      if (!column)
        return recorded(CHART.category, {
          name: label(old.rows[row - 1]![0] ?? ""),
          to: label(next.rows[row - 1]![0]!),
        });
      return recorded(CHART.cell, {
        row: nameAt(next, row - 1),
        name: next.groups.find(group => group.column === column)?.name ?? next.header[column]!,
        was: said(old.rows[row - 1]![column]),
        now: said(next.rows[row - 1]![column]),
      });
    }
    case "unit": {
      const [counted] = old.rows.flatMap((cells, row) =>
        cells.flatMap((cell, k) =>
          cell === next.rows[row]![k]
            ? []
            : [recorded(CHART_TOO.counted, { was: said(cell), now: said(next.rows[row]![k]) })],
        ),
      );
      return (
        (edit.value ? recorded(CHART.unit, { name: edit.value }) : recorded(CHART.unitless)) +
        (counted ?? "")
      );
    }
    case "labels":
      return recorded(edit.value ? CHART.labels : CHART.unlabelled);
    case "category-add":
      return recorded(CHART.categoryAdded, { name: nameAt(next, next.rows.length - 1) });
    case "category-del":
      return recorded(CHART.categoryDeleted, { name: nameAt(old, edit.at - 1) });
    case "series-add":
      return recorded(CHART.seriesAdded, { name: next.header.at(-1)! });
    case "series-del":
      return recorded(CHART.seriesDeleted, {
        name: old.groups.find(({ column }) => column === edit.at)!.name,
      });
  }
}

export type Twin = "follows" | "apart" | "torn";
export function twinOf(edit: ChartEdit, mine: Raw, other: Raw | null): Twin {
  const [here, there] = [readChart(mine)!, readChart(other)],
    when = (on: boolean): Twin => (on ? "follows" : "apart");
  const aligned =
    there !== null &&
    here.header.length === there.header.length &&
    here.rows.length === there.rows.length;
  switch (edit.key) {
    case "type":
      return when(there?.kind === here.kind);
    case "labels":
      return when(there !== null && labelled(there) === labelled(here));
    case "unit":
      return "apart";
    case "axis":
      return when(there !== null && there.limits[edit.edge] === here.limits[edit.edge]);
    case "cell": {
      const [row, column] = edit.cell;
      return when(
        row > 0 &&
          column > 0 &&
          aligned &&
          same(there.rows[row - 1]![column] ?? null, here.rows[row - 1]![column] ?? null),
      );
    }
    default:
      return aligned ? "follows" : "torn";
  }
}
