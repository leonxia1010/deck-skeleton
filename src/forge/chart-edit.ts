import { type SeriesSpec, guessEngine, label, labelsOf, resolveSeries, ROUND, table, TYPES } from "../pptx/chart-data.ts";
import { PythonTypeError, str, truthy, ValueError } from "../python.ts";
import type { Json, Raw } from "./deck.ts";
import { unitOf, withUnit } from "./number-format.ts";
import { json, leaf, object, oneOf, type Shape, type Shaped, text } from "./shape.ts";

const isIndex = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const place = leaf("从 1 数的整数，表头和类别名那一列是第 0", (v): v is number => isIndex(v) && v > 0);
const EDITS = {
  "type": object({ value: oneOf(Object.keys(TYPES)) }),
  "cell": object({ cell: leaf(" [行, 列]，从 0 数，第 0 行是表头", (v): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(isIndex)), value: json }),
  "unit": object({ value: text }),
  "labels": object({ value: oneOf([true, false]) }),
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

export const KINDS = { bar: "柱状图", line: "折线图", area: "面积图", pie: "饼图", doughnut: "环形图" } as const;
export type Kind = keyof typeof KINDS;
export type View = {
  readonly kind: Kind;
  readonly header: readonly string[];
  readonly rows: readonly (readonly Json[])[];
  readonly groups: readonly SeriesSpec[];
  readonly drawn: readonly SeriesSpec[];
  readonly formatOf: (column: number) => string;
};

const isRaw = (v: Json | undefined): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const cellsIn = (row: Json): Json[] => (Array.isArray(row) ? row : ((row as Raw).tr as Json[]));
const isRow = (row: Json) => Array.isArray(row) || (isRaw(row) && Array.isArray(row.tr));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const chartIn = (block: Raw | null | undefined): Raw | null => (block && isRaw(block.chart) && (truthy(block.chart_engine) ? block.chart_engine : guessEngine(block.chart)) === "mso" ? block.chart : null);

export function readChart(chart: Raw | null): View | null {
  if (!chart) return null;
  const given = chart.type === undefined ? "bar" : str(chart.type), kind = given === "column" ? "bar" : given;
  if (!Object.hasOwn(KINDS, kind) || !isRaw(chart.data) || !Array.isArray(chart.data.table) || !chart.data.table.every(isRow)) return null;
  try {
    const [head, rows, formats] = table(chart.data), groups = resolveSeries(chart.series, head);
    return { kind: kind as Kind, header: head.map(label), rows: rows as Json[][], groups, drawn: kind === "pie" ? groups.slice(0, 1) : groups, formatOf: column => str(formats.get(column) ?? "") };
  } catch (e) {
    if (e instanceof ValueError || e instanceof PythonTypeError) return null;
    throw e;
  }
}

const formatsIn = ({ drawn, formatOf }: View) => drawn.flatMap(({ column, spec }) => [formatOf(column), labelsOf(spec)?.format].filter(code => typeof code === "string"));
export function unitIn(view: View): string | null {
  const units = new Set(formatsIn(view).map(unitOf));
  return units.size > 1 ? null : ([...units][0] ?? "");
}
export const labelled = ({ drawn }: View): boolean => drawn.length > 0 && drawn.every(({ spec }) => labelsOf(spec) !== null);

const LONGEST_FORMAT = 255;
const nameAt = ({ rows }: View, row: number) => label(rows[row]?.[0] ?? "") || `第 ${row + 1} 个类别`;

type Rule = "categories" | "groups" | "nameless" | "twice" | "corner" | "number" | "negative" | "long";
type Fault = { readonly rule: Rule; readonly key: string; readonly of: string };
const SAYS: Readonly<Record<Rule, (of: string, kind: Kind) => string>> = {
  categories: () => "图里至少要有一个类别。要删整张图，选中它按 Delete",
  groups: () => "图里至少要有一组数。要删整张图，选中它按 Delete",
  nameless: () => "每组数都要有名字",
  twice: of => `已经有一组数叫${of}了，换一个名字`,
  corner: of => `${of}是类别那一列的名字，这组数换一个名字`,
  number: of => `${of}不是数字。这里只填数字，单位写在「单位」里`,
  negative: (of, kind) => `${KINDS[kind]}画不了负数，${of}。改成 0 或正数，或者用别的图`,
  long: () => "单位太长了，写短一点",
};
const BROKEN = "这张图的写法有地方不对，画不出来。写成一条意见，让 AI 改好";

function faultsOf(view: View): Fault[] {
  const { kind, header, rows, groups, drawn } = view, names = groups.map(({ name }) => name);
  const fault = (rule: Rule, of = "", key = of): Fault => ({ rule, key, of });
  return [
    ...(rows.length ? [] : [fault("categories")]),
    ...(groups.length ? [] : [fault("groups")]),
    ...names.flatMap((name, k) => (!name.trim() ? [fault("nameless")] : names.indexOf(name) < k ? [fault("twice", `「${name}」`)] : name === header[0] ? [fault("corner", `「${name}」`)] : [])),
    ...drawn.flatMap(({ column }) => rows.flatMap((cells, row) => {
      const value = cells[column] ?? null;
      if (value === null) return [];
      if (typeof value !== "number") return [fault("number", `「${str(value)}」`)];
      return ROUND.has(kind) && value < 0 ? [fault("negative", `「${nameAt(view, row)}」是 ${value}`, `${value}`)] : [];
    })),
    ...(formatsIn(view).some(code => code.length > LONGEST_FORMAT) ? [fault("long")] : []),
  ];
}

export function whyNotChart(chart: Raw | null, edit: ChartEdit): string | null {
  const view = readChart(chart);
  if (!view) return BROKEN;
  const { header, rows, groups } = view, gone = "图表里已经没有这一格了，等页面换上新内容再改";
  if (edit.key === "cell") {
    const [row, column] = edit.cell;
    if (row > rows.length || column >= header.length) return gone;
    if ((row === 0 || column === 0) && typeof edit.value !== "string") return "名字要写成一串字";
  }
  if (edit.key === "category-del" && edit.at > rows.length) return gone;
  if (edit.key === "series-del") {
    if (!groups.some(({ column }) => column === edit.at)) return gone;
    if (groups.length < 2) return SAYS.groups("", view.kind);
  }
  if (edit.key === "unit" && edit.value.includes('"')) return "单位里不能有英文双引号";
  const next = readChart(chartAfter(chart!, edit, "zh"))!, before = faultsOf(view).map(({ rule, key }) => `${rule} ${key}`);
  const fresh = faultsOf(next).filter(({ rule, key }) => {
    const at = before.indexOf(`${rule} ${key}`);
    if (at >= 0) before.splice(at, 1);
    return at < 0;
  });
  if (!fresh.length) return null;
  const { rule } = fresh[0]!;
  return SAYS[rule](fresh.filter(one => one.rule === rule).map(({ of }) => of).join("，"), next.kind);
}

const padded = (cells: readonly Json[], size: number, blank: Json): Json[] => [...cells, ...Array<Json>(Math.max(0, size - cells.length)).fill(blank)];
const nameOf = (item: Json) => label(isRaw(item) ? (item.value ?? "") : item);
const listed = ({ series }: Raw): Json[] | null => (Array.isArray(series) && series.length ? series : null);
const onItems = (chart: Raw, change: (items: Json[]) => Json[]): Raw => {
  const items = listed(chart);
  return items ? { ...chart, series: change(items) } : chart;
};
const onRows = (chart: Raw, change: (cells: Json[], row: number) => Json[]): Raw => {
  const data = chart.data as Raw;
  return { ...chart, data: { ...data, table: (data.table as Json[]).map((row, k) => (Array.isArray(row) ? change(row, k) : { ...(row as Raw), tr: change(cellsIn(row), k) })) } };
};
const onColumns = (chart: Raw, key: "col_formats" | "col_types", change: (cells: Json[]) => Json[]): Raw => {
  const data = chart.data as Raw;
  return Array.isArray(data[key]) ? { ...chart, data: { ...data, [key]: change(data[key]) } } : chart;
};

function byName(chart: Raw): Raw {
  const { header, groups } = readChart(chart)!;
  const lost = new Map(groups.filter(({ name, column }) => header[column] !== name).map(({ name, column }) => [column, name]));
  const heads = lost.size ? onRows(chart, (cells, row) => (row ? cells : cells.map((cell, k) => lost.get(k) ?? cell))) : chart;
  return onItems(heads, items => items.map((item, k) => (nameOf(item) === groups[k]!.name ? item : isRaw(item) ? { ...item, value: groups[k]!.name } : groups[k]!.name)));
}

function freeName(taken: readonly string[], name: (n: number) => string): string {
  for (let n = taken.length + 1; ; n++) if (!taken.includes(name(n))) return name(n);
}

function renamed(chart: Raw, column: number, name: string): Raw {
  const next = byName(chart), was = readChart(next)!.header[column];
  const put = onRows(next, (cells, row) => (row ? cells : cells.with(column, name)));
  return column ? onItems(put, items => items.map(item => (nameOf(item) !== was ? item : isRaw(item) ? { ...item, value: name } : name))) : put;
}

function withoutRow(chart: Raw, row: number): Raw {
  const data = chart.data as Raw, gone = row - 1;
  const moved = (point: Json): Json[] => (!isRaw(point) || typeof point.index !== "number" || point.index < gone ? [point] : point.index === gone ? [] : [{ ...point, index: point.index - 1 }]);
  return onItems({ ...chart, data: { ...data, table: (data.table as Json[]).toSpliced(row, 1) } }, items => items.map(item => (isRaw(item) && Array.isArray(item.points) ? { ...item, points: item.points.flatMap(moved) } : item)));
}

function withRow(chart: Raw, zh: boolean): Raw {
  const { header, rows } = readChart(chart)!, data = chart.data as Raw, all = data.table as Json[], last = all.at(-1)!;
  const cells = [freeName(rows.map(row => label(row[0] ?? "")), n => (zh ? `类别 ${n}` : `Category ${n}`)), ...Array<Json>(header.length - 1).fill(null)];
  return { ...chart, data: { ...data, table: [...all, Array.isArray(last) ? cells : { tr: cells }] } };
}

function withoutColumn(chart: Raw, column: number): Raw {
  const next = byName(chart), was = readChart(next)!.header[column], drop = (cells: Json[]) => cells.filter((_, k) => k !== column);
  return onItems(onColumns(onColumns(onRows(next, drop), "col_formats", drop), "col_types", drop), items => items.filter(item => nameOf(item) !== was));
}

function withColumn(chart: Raw, zh: boolean): Raw {
  const next = byName(chart), view = readChart(next)!, { header, drawn, formatOf } = view, size = header.length;
  const name = freeName(header, n => (zh ? `第 ${n - 1} 组` : `Series ${n - 1}`)), format = drawn[0] ? formatOf(drawn[0].column) : "", labels = labelled(view) ? (drawn.at(-1)!.spec.labels as Json) : null;
  const wide = onColumns(onRows(next, (cells, row) => [...padded(cells, size, null), row ? null : name]), "col_types", types => [...padded(types, size, "number"), "number"]);
  return onItems(onColumns(wide, "col_formats", codes => [...padded(codes, size, ""), format]), items => [...items, labels ? { value: name, labels } : name]);
}

function measured(chart: Raw, unit: string): Raw {
  const { header, groups, formatOf } = readChart(chart)!, data = chart.data as Raw, turned = (code: string) => withUnit(code, unit).replace(/^General$/, "");
  const now = groups.map(({ column }) => [column, turned(formatOf(column))] as const).filter(([column, code]) => code !== formatOf(column));
  const formats = Array.isArray(data.col_formats) ? data.col_formats : [];
  const put = now.length ? { ...chart, data: { ...data, col_formats: padded(formats, header.length, "").map((code, k) => now.find(([column]) => column === k)?.[1] ?? code) } } : chart;
  return onItems(put, items => items.map(item => (isRaw(item) && isRaw(item.labels) && typeof item.labels.format === "string" ? { ...item, labels: { ...item.labels, format: withUnit(item.labels.format, unit) } } : item)));
}

function marked(chart: Raw, on: boolean): Raw {
  const turned = (item: Json): Json => {
    const spec = isRaw(item) ? item : { value: item }, { labels, ...rest } = spec;
    if ((labelsOf(spec) !== null) === on) return item;
    if (!isRaw(labels)) return on ? { ...rest, labels: true } : rest;
    const { show: _, ...look } = labels;
    return { ...rest, labels: !on ? { ...labels, show: false } : Object.keys(look).length ? look : true };
  };
  const items = listed(chart) ?? readChart(chart)!.groups.map(({ name }) => name), next = items.map(turned);
  return same(items, next) ? chart : { ...chart, series: next };
}

export function chartAfter(chart: Raw, edit: ChartEdit, lang: string): Raw {
  const zh = lang.startsWith("zh");
  switch (edit.key) {
    case "type":
      return "type" in chart ? { ...chart, type: edit.value } : { type: edit.value, ...chart };
    case "cell": {
      const [row, column] = edit.cell;
      return row ? onRows(chart, (cells, k) => (k === row ? padded(cells, column + 1, null).with(column, edit.value) : cells)) : renamed(chart, column, str(edit.value));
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
  const [old, next] = [readChart(was)!, readChart(now)!], said = (value: Json | undefined) => (value == null ? "空" : str(value));
  switch (edit.key) {
    case "type":
      return `换成${KINDS[next.kind]}`;
    case "cell": {
      const [row, column] = edit.cell;
      if (!row) return `「${old.header[column]}」这组数改名「${next.header[column]}」`;
      if (!column) return `类别「${label(old.rows[row - 1]![0] ?? "")}」改名「${label(next.rows[row - 1]![0]!)}」`;
      return `「${nameAt(next, row - 1)}」的「${next.groups.find(group => group.column === column)?.name ?? next.header[column]}」从 ${said(old.rows[row - 1]![column])} 改成 ${said(next.rows[row - 1]![column])}`;
    }
    case "unit":
      return edit.value ? `单位改成「${edit.value}」` : "去掉单位";
    case "labels":
      return edit.value ? "标出数" : "不标数";
    case "category-add":
      return `加类别「${nameAt(next, next.rows.length - 1)}」`;
    case "category-del":
      return `删掉类别「${nameAt(old, edit.at - 1)}」`;
    case "series-add":
      return `加一组数「${next.header.at(-1)}」`;
    case "series-del":
      return `删掉「${old.groups.find(({ column }) => column === edit.at)!.name}」这组数`;
  }
}

export type Twin = "follows" | "apart" | "torn";
export function twinOf(edit: ChartEdit, mine: Raw, other: Raw | null): Twin {
  const [here, there] = [readChart(mine)!, readChart(other)], when = (on: boolean): Twin => (on ? "follows" : "apart");
  const aligned = there !== null && here.header.length === there.header.length && here.rows.length === there.rows.length;
  switch (edit.key) {
    case "type":
      return when(there?.kind === here.kind);
    case "labels":
      return when(there !== null && labelled(there) === labelled(here));
    case "unit":
      return "apart";
    case "cell": {
      const [row, column] = edit.cell;
      return when(row > 0 && column > 0 && aligned && same(there.rows[row - 1]![column] ?? null, here.rows[row - 1]![column] ?? null));
    }
    default:
      return aligned ? "follows" : "torn";
  }
}
