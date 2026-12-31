export type Part = { readonly text: string; readonly styled: boolean; readonly gap: boolean };
export type Line = readonly Part[];

const filled = (text: string) => text.trim() !== "";

export function trimmed(typed: readonly string[]): string[] {
  const values = typed.map(text => text.replace(/\r\n?/g, "\n")),
    first = values.findIndex(filled),
    last = values.findLastIndex(filled);
  return values.map((text, k) => {
    if (k < first || k > last) return "";
    const rest = k === first ? text.trimStart() : text;
    return k === last ? rest.trimEnd() : rest;
  });
}

export function settled(line: Line, typed: readonly string[]): Line {
  const values = trimmed(typed),
    out: Part[] = [];
  let gap = false;
  line.forEach((part, k) => {
    const text = values[k]!;
    gap ||= part.gap;
    if (filled(text)) {
      out.push({ text, styled: part.styled, gap: gap && out.length > 0 });
      gap = false;
    } else gap ||= text !== "";
  });
  return out;
}

export const edited = (lines: readonly Line[], at: number, typed: readonly string[]): Line[] => {
  const line = settled(lines[at]!, typed);
  return line.length ? lines.with(at, line) : lines.toSpliced(at, 1);
};
export const textsOf = (lines: readonly Line[]): string[][] =>
  lines.map(line => line.map(({ text }) => text));
export const spoken = (line: Line): string =>
  line.map(({ text, gap }) => (gap ? " " : "") + text).join("");
