import { keep, remembered } from "./ui.ts";

const FRESH = `deck-forge-fresh:${location.pathname}`;
let names: Set<string> | null = null;
const all = () => (names ??= new Set(remembered<string[]>(FRESH) ?? []));

export function freshen(pages: Iterable<string>): void {
  for (const name of pages) all().add(name);
  keep(FRESH, [...all()]);
}
export function fresh(section: HTMLElement, viewed: boolean): boolean {
  const name = section.dataset.page;
  if (name === undefined || !all().has(name)) return false;
  if (!viewed || document.hidden) return true;
  all().delete(name);
  keep(FRESH, [...all()]);
  return false;
}
