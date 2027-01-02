import type { Json, Raw } from "./deck.ts";
import { raw } from "./shape.ts";

export function walk(list: readonly Raw[] | null): Raw[] {
  return (list ?? []).flatMap(b =>
    raw.fits(b) ? [b, ...(Array.isArray(b.group) ? walk(b.group as Raw[]) : [])] : [],
  );
}

export function without(block: Raw, ...keys: readonly string[]): Raw {
  return Object.fromEntries(
    Object.entries(block)
      .filter(([key]) => !keys.includes(key))
      .map(([key, v]): [string, Json] => [
        key,
        key === "group" && Array.isArray(v) ? v.map(b => without(b as Raw, ...keys)) : v,
      ]),
  );
}
