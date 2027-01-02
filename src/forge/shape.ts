import type { Json, Raw } from "./deck.ts";

type Fault = { at: string; says: string };
export type Shape<T> = { fault: (v: unknown) => Fault | null; fits: (v: unknown) => v is T };
export type Shaped<S> = S extends Shape<infer T> ? T : never;

type Fields = Record<string, Shape<unknown>>;
type MayMiss<F extends Fields> = {
  [K in keyof F]: undefined extends Shaped<F[K]> ? K : never;
}[keyof F];
type Filled<F extends Fields> = { [K in Exclude<keyof F, MayMiss<F>>]: Shaped<F[K]> } & {
  [K in MayMiss<F>]?: Shaped<F[K]>;
};

export const isRaw = (v: unknown): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function rawIn(text: string | undefined): Raw | null {
  try {
    const data: unknown = JSON.parse(text ?? "");
    return isRaw(data) ? data : null;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
}

const wrong = (v: unknown, want: string): Fault => ({
  at: "",
  says: `${v === undefined ? "没写" : "不对"}，要写成${want}`,
});

function shape<T>(fault: (v: unknown) => Fault | null): Shape<T> {
  return { fault, fits: (v): v is T => fault(v) === null };
}

export function leaf<T>(want: string, is: (v: unknown) => v is T): Shape<T> {
  return shape(v => (is(v) ? null : wrong(v, want)));
}

export const text = leaf("一串字", (v): v is string => typeof v === "string");
export const textOrNull = leaf(
  "一串字或 null",
  (v): v is string | null => typeof v === "string" || v === null,
);
export const number = leaf("一个数", (v): v is number => typeof v === "number");
export const raw = leaf(" {…}", isRaw);
export const source = leaf(
  "这一页的源文件：一整段合法的 JSON {…}",
  (v): v is string => typeof v === "string" && rawIn(v) !== null,
);
export const json = leaf("一个值", (v): v is Json => v !== undefined);

export function oneOf<const T extends string | boolean>(values: readonly T[]): Shape<T> {
  return leaf(` ${values.join("、")}`, (v): v is T => values.some(x => x === v));
}

export function maybe<T>(inner: Shape<T>): Shape<T | undefined> {
  return shape(v => (v === undefined ? null : inner.fault(v)));
}

export function object<F extends Fields>(fields: F): Shape<Filled<F>> {
  return shape(v => {
    if (!isRaw(v)) return wrong(v, " {…}");
    for (const [key, inner] of Object.entries(fields)) {
      const fault = inner.fault(v[key]);
      if (fault) return { at: `的 ${key} ${fault.at}`, says: fault.says };
    }
    return null;
  });
}

export function list<T>(inner: Shape<T>): Shape<T[]> {
  return shape(v => {
    if (!Array.isArray(v)) return wrong(v, "列表 […]");
    for (const [k, item] of v.entries()) {
      const fault = inner.fault(item);
      if (fault) return { at: `第 ${k + 1} 项${fault.at}`, says: fault.says };
    }
    return null;
  });
}

export function rule<T>(inner: Shape<T>, broken: (v: T) => Fault | null): Shape<T> {
  return shape(v => (inner.fits(v) ? broken(v) : inner.fault(v)));
}
