import { keepInTab, keptInTab } from "./session.ts";

const FRESH = `deck-forge-fresh:${location.pathname}`;
let names: Set<string> | null = null;
const all = () => (names ??= new Set(keptInTab<string[]>(FRESH) ?? []));

export function freshen(pages: Iterable<string>): void {
  for (const name of pages) all().add(name);
  keepInTab(FRESH, [...all()]);
}
export function fresh(section: HTMLElement, viewed: boolean): boolean {
  const name = section.dataset.page;
  if (name === undefined || !all().has(name)) return false;
  if (!viewed || document.hidden) return true;
  all().delete(name);
  keepInTab(FRESH, [...all()]);
  return false;
}
