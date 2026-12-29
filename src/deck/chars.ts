import { SPACE } from "../python.ts";

export const S = `[${SPACE}]`;
export const WORD_CHARS = String.raw`\p{L}\p{N}_`;
export const WORD = `[${WORD_CHARS}]`;
export const STARTS = `(?<!${WORD})`;
export const ENDS = `(?!${WORD})`;
export const DIGIT = String.raw`\p{Nd}`;

export function byCodePoint(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let k = 0; k < n; k++) {
    const x = a.codePointAt(k)!,
      y = b.codePointAt(k)!;
    if (x !== y) return x - y;
    if (x > 0xffff) k++;
  }
  return a.length - b.length;
}

export function codePoints(text: string, from: number, to?: number): string {
  return Array.from(text).slice(from, to).join("");
}
