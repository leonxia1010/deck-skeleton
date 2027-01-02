import type { Raw } from "./deck.ts";
import { raw } from "./shape.ts";

export function walk(list: readonly Raw[] | null): Raw[] {
  return (list ?? []).flatMap(b =>
    raw.fits(b) ? [b, ...(Array.isArray(b.group) ? walk(b.group as Raw[]) : [])] : [],
  );
}
