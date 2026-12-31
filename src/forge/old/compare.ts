import type { Picture } from "../png.ts";
import type { Rect } from "./seen.ts";

export const TOLERANCE = 16;
export type Marked = { mask: Uint8Array; raw: number; bad: number };

const near = (a: Uint8Array, i: number, b: Uint8Array, j: number): boolean =>
  Math.abs(a[i]! - b[j]!) <= TOLERANCE &&
  Math.abs(a[i + 1]! - b[j + 1]!) <= TOLERANCE &&
  Math.abs(a[i + 2]! - b[j + 2]!) <= TOLERANCE;

export function differing(old: Picture, now: Picture): Marked {
  const { width, height, rgb: a } = old,
    b = now.rgb,
    mask = new Uint8Array(width * height);
  const spanned = (from: Uint8Array, at: number, to: Uint8Array, x: number, y: number): boolean => {
    const [left, right, top, bottom] = [
      Math.max(0, x - 1),
      Math.min(width - 1, x + 1),
      Math.max(0, y - 1),
      Math.min(height - 1, y + 1),
    ];
    for (let c = 0; c < 3; c++) {
      let low = 255,
        high = 0;
      for (let v = top; v <= bottom; v++)
        for (let u = left; u <= right; u++) {
          const value = to[(v * width + u) * 3 + c]!;
          if (value < low) low = value;
          if (value > high) high = value;
        }
      const own = from[at + c]!;
      if (own < low - TOLERANCE || own > high + TOLERANCE) return false;
    }
    return true;
  };
  let raw = 0,
    bad = 0;
  for (let k = 0; k < width * height; k++) {
    const at = k * 3;
    if (near(a, at, b, at)) continue;
    raw++;
    const x = k % width,
      y = (k - x) / width;
    if (spanned(a, at, b, x, y) && spanned(b, at, a, x, y)) continue;
    mask[k] = 1;
    bad++;
  }
  return { mask, raw, bad };
}

export type Owner = { region: Rect };

export function blame<T extends Owner>(
  { mask }: Marked,
  owners: readonly T[],
  width = 1920,
  height = 1080,
): { by: Map<T, number>; loose: number; spot: Rect | null } {
  const by = new Map<T, number>();
  let loose = 0,
    box: [number, number, number, number] | null = null;
  for (let k = 0; k < width * height; k++) {
    if (!mask[k]) continue;
    const x = k % width,
      y = (k - x) / width;
    const owner = owners.findLast(
      ({ region: [a, b, w, h] }) => x >= a - 1 && x <= a + w && y >= b - 1 && y <= b + h,
    );
    if (owner) by.set(owner, (by.get(owner) ?? 0) + 1);
    else {
      loose++;
      box = box
        ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)]
        : [x, y, x, y];
    }
  }
  return {
    by,
    loose,
    spot: box && [box[0], box[1], box[2] - box[0] + 1, box[3] - box[1] + 1],
  };
}
