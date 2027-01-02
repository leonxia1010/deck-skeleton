import type { Json, Raw } from "./deck.ts";

export type Marked = { file: string; section: string | null };
export type Section<P> = { name: string | null; first: P; pages: P[] };
export type Shift = { moved?: readonly string[]; under?: string };

export const sectionName = (v: Json | undefined): string | null =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim() || null : null;

export const unmarked = ({ section: _, ...raw }: Raw): Raw => raw;

export function sectionsOf<P extends { section: string | null }>(
  pages: readonly P[],
): Section<P>[] {
  const out: Section<P>[] = [];
  for (const page of pages) {
    if (page.section !== null || !out.length)
      out.push({ name: page.section, first: page, pages: [page] });
    else out.at(-1)!.pages.push(page);
  }
  return out;
}

const LOOSE = { zh: "默认节", en: "Default Section" };
const isLoose = (name: string) => Object.values(LOOSE).includes(name);

export function sectionsFor<P extends { section: string | null }>(
  pages: readonly P[],
  keeps: (page: P) => boolean,
  lang: string,
): { name: string; panels: number }[] {
  const left = sectionsOf(pages)
    .map(s => ({ name: s.name, panels: s.pages.filter(keeps).length }))
    .filter(s => s.panels > 0);
  return left.some(s => s.name !== null)
    ? left.map(s => ({
        name: s.name ?? LOOSE[lang.startsWith("zh") ? "zh" : "en"],
        panels: s.panels,
      }))
    : [];
}

export function startsIn(
  sections: readonly { name: string; slides: readonly number[] }[],
): Map<number, string> {
  const full = sections.filter(s => s.slides.length > 0),
    named =
      full[0] && isLoose(full[0].name) && Math.min(...full[0].slides) === 0 ? full.slice(1) : full;
  return new Map(named.map(s => [Math.min(...s.slides), sectionName(s.name) ?? "无标题节"]));
}

export function remarked(
  before: readonly Marked[],
  after: readonly string[],
  { moved = [], under }: Shift = {},
): Map<string, string | null> {
  const named = sectionsOf(before)
    .filter(s => s.name !== null)
    .map(s => ({ name: s.name!, files: s.pages.map(p => p.file) }));
  const starts = new Map<string, string>(),
    first = (files: readonly string[]) => after.find(f => files.includes(f)),
    whole: typeof named = [];
  for (const s of named) {
    const stay = s.files.filter(f => !moved.includes(f)),
      joined = under !== undefined && s.files.includes(under) ? moved : [],
      start = first([...stay, ...joined]);
    if (start !== undefined) starts.set(start, s.name);
    else if (under === undefined) whole.push(s);
  }
  for (const s of whole) {
    const start = first(s.files),
      next =
        start === undefined
          ? undefined
          : after.slice(after.indexOf(start)).find(f => !moved.includes(f));
    if (start !== undefined && (next === undefined || starts.has(next))) starts.set(start, s.name);
  }
  return new Map(
    before
      .filter(p => after.includes(p.file) && (starts.get(p.file) ?? null) !== p.section)
      .map(p => [p.file, starts.get(p.file) ?? null]),
  );
}

export function movedWhole(before: readonly Marked[], moved: readonly string[]): string | null {
  return (
    sectionsOf(before).find(
      s =>
        s.name !== null &&
        s.pages.length === moved.length &&
        s.pages.every(p => moved.includes(p.file)),
    )?.name ?? null
  );
}
