import { formatG } from "../python.ts";

export type Placed = Readonly<{
  slide: number;
  path: string;
  kind: string;
  bbox: readonly [number, number, number, number];
  hasText: boolean;
}>;

export function checkBounds(placed: Iterable<Placed>, width: number, height: number, tolerance = 0.5): string[] {
  const warnings: string[] = [];
  for (const item of placed) {
    if (!item.hasText) continue;
    const [left, top, itemWidth, itemHeight] = item.bbox;
    const outside = left < -tolerance || top < -tolerance || left + itemWidth > width + tolerance || top + itemHeight > height + tolerance;
    if (outside) {
      const box = item.bbox.map(formatG).join(", ");
      warnings.push(`[slide ${item.slide}] ${item.path}: ${item.kind} at bbox [${box}]pt extends beyond the ${formatG(width)}x${formatG(height)}pt slide`);
    }
  }
  return warnings;
}
