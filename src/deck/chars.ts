export const SPACE = String.raw`\t\n\x0b\x0c\r\x1c-\x1f \x85\xa0  -     　`;
export const S = `[${SPACE}]`;
export const WORD_CHARS = String.raw`\p{L}\p{N}_`;
export const WORD = `[${WORD_CHARS}]`;
export const STARTS = `(?<!${WORD})`;
export const ENDS = `(?!${WORD})`;
export const DIGIT = String.raw`\p{Nd}`;

const EDGES = new RegExp(`^${S}+|${S}+$`, "g");
const GAPS = new RegExp(`${S}+`);

export function strip(text: string): string {
  return text.replace(EDGES, "");
}

export function words(text: string): string[] {
  return text.split(GAPS).filter(Boolean);
}

export function byCodePoint(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let k = 0; k < n; k++) {
    const x = a.codePointAt(k)!, y = b.codePointAt(k)!;
    if (x !== y) return x - y;
    if (x > 0xffff) k++;
  }
  return a.length - b.length;
}

export function codePoints(text: string, from: number, to?: number): string {
  return Array.from(text).slice(from, to).join("");
}
