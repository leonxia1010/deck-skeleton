import { iterate, repr, str, truthy, ValueError } from "../python.ts";
import type { ChartKind } from "./chart.ts";
import type { Json, JsonObject } from "./schema.ts";

export type Bar = Readonly<{ from: number; to: number }>;
export type SeriesSpec = Readonly<{ name: string; column: number; spec: JsonObject }>;

export const TYPES: Readonly<Record<string, ChartKind>> = {
  bar: "column",
  column: "column",
  line: "line",
  area: "area",
  pie: "pie",
  doughnut: "doughnut",
};
export const ROUND = new Set(["pie", "doughnut"]);

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function guessEngine(spec: JsonObject): string {
  if (Object.hasOwn(spec, "mark") || Object.hasOwn(spec, "encoding")) return "vega_lite";
  if (Object.hasOwn(spec, "layout") || Object.hasOwn(spec, "nodes")) return "smartart";
  return "mso";
}

export function table(
  data: Json | undefined,
): readonly [header: Json[], rows: Json[][], formats: Map<number, Json>] {
  if (!isObject(data) || !Array.isArray(data.table) || !data.table.length)
    throw new ValueError("an mso chart needs `data.table` with a header row");
  const rows = (data.table as readonly Json[]).map(row =>
    isObject(row) ? iterate(Object.hasOwn(row, "tr") ? row.tr! : []) : iterate(row),
  );
  const given = data.col_formats;
  const formats = new Map<number, Json>();
  if (Array.isArray(given))
    (given as readonly Json[]).forEach((text, index) => truthy(text) && formats.set(index, text));
  return [rows[0]!, rows.slice(1), formats];
}

export function resolveSeries(given: Json | undefined, header: readonly Json[]): SeriesSpec[] {
  const names = header.map(label);
  const items: readonly Json[] = Array.isArray(given) && given.length ? given : names.slice(1);
  return items.map((item, position) => {
    const spec = isObject(item) ? item : {};
    const name = label(isObject(item) ? (Object.hasOwn(item, "value") ? item.value! : "") : item);
    const column = names.slice(1).includes(name) ? names.indexOf(name) : position + 1;
    if (column >= names.length)
      throw new ValueError(`series ${repr(name)} has no column in data.table`);
    return { name: name || names[column]!, column, spec };
  });
}

export function stacksOf(
  series: readonly Readonly<{ values: readonly (number | null)[] }>[],
  count: number,
  share: boolean,
): (Bar | null)[][] {
  const columns = Array.from({ length: count }, (_, index) => {
    const values = series.map(item => item.values[index] ?? null);
    const whole = share
      ? values.reduce<number>((sum, value) => sum + Math.abs(value ?? 0), 0) || 1
      : 1;
    let [up, down] = [0, 0];
    return values.map((value): Bar | null => {
      if (value === null) return null;
      const from = value < 0 ? down : up,
        to = from + value / whole;
      if (value < 0) down = to;
      else up = to;
      return { from, to };
    });
  });
  return series.map((_, at) => columns.map(column => column[at]!));
}

export function labelsOf(spec: JsonObject): JsonObject | null {
  const labels = isObject(spec.labels) ? spec.labels : {};
  return truthy(spec.labels) && truthy(labels.show ?? true) ? labels : null;
}

export function label(value: Json): string {
  return typeof value === "number" && Number.isInteger(value)
    ? BigInt(value).toString()
    : str(value);
}

export function number(value: Json): number | null {
  return typeof value === "number" ? value : null;
}
