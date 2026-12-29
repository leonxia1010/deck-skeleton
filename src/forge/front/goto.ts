import { inUse, pageFileOf } from "./address.js";
import { commandButton } from "./buttons.ts";
import { raws, work } from "./doc.js";
import { el, isObj } from "./dom.js";
import { closeFind } from "./find.ts";
import * as host from "./host.ts";
import { titleOf } from "./overview.ts";
import { pickOnly } from "./pages.js";
import { partsNow } from "./sections.ts";
import { commit } from "./text.js";
import { closeOverview, ui } from "./ui.ts";

type Hit = {
  readonly file: string;
  readonly number: number;
  readonly title: string;
  readonly section: string | null;
};

const card = el("div"),
  what = el("input") as HTMLInputElement,
  list: HTMLElement = el("div", "fe-hits"),
  trouble: HTMLElement = el("p", "fe-none", "没找到");
card.id = "fe-goto";
let hits: readonly Hit[] = [];
let at = 0;

export const gotoOpen = () => card.classList.contains("open");
export function openGoto(): void {
  commit();
  closeFind();
  if (ui.view.at === "over") closeOverview();
  card.classList.add("open");
  what.focus();
  what.select();
  search(pageFileOf(host.current().el));
}
export function closeGoto(): void {
  card.classList.remove("open");
  (document.activeElement as HTMLElement | null)?.blur();
}

const pageIn = (file: string, lang: string): HTMLElement | undefined =>
  host
    .list(lang)
    .filter(page => pageFileOf(page) === file)
    .map(inUse)[0];
function titlesOf(file: string): string[] {
  const raw = (work[file as keyof typeof work] ?? raws[file as keyof typeof raws] ?? {}) as Record<
      string,
      { title?: unknown } | undefined
    >,
    { lang } = host.current();
  return [lang, ...host.deck.langs.filter(other => other !== lang)]
    .flatMap(l => {
      const page = pageIn(file, l),
        given = isObj(raw[l]) ? raw[l]!.title : null;
      return [page ? titleOf(page) : "", typeof given === "string" ? given : ""];
    })
    .map(title => title.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}
function search(kept?: string): void {
  const wanted = what.value.trim().toLowerCase();
  let number = 0;
  hits = partsNow().flatMap(part =>
    part.pages.flatMap(({ file, name }): Hit[] => {
      number++;
      const titles = titlesOf(file).filter(title => title !== name);
      return [...titles, name].some(words => words.toLowerCase().includes(wanted))
        ? [{ file, number, title: titles[0] ?? name, section: part.name }]
        : [];
    }),
  );
  at = Math.max(
    0,
    hits.findIndex(hit => hit.file === kept),
  );
  draw();
}
function draw(): void {
  list.replaceChildren(
    ...hits.flatMap((hit, k) => {
      const row = el("button", "fe-hit", `第 ${hit.number} 页　${hit.title}`) as HTMLButtonElement;
      row.type = "button";
      row.title = hit.title;
      row.onmousedown = e => e.preventDefault();
      row.onclick = () => visit(k);
      return hit.section !== null &&
        hit.section !== undefined &&
        hits[k - 1]?.section !== hit.section
        ? [el("h4", "", hit.section), row]
        : [row];
    }),
  );
  trouble.hidden = hits.length > 0;
  list.hidden = !hits.length;
  light();
}
function light(): void {
  const rows = [...list.querySelectorAll<HTMLElement>(".fe-hit")];
  rows.forEach((row, k) => row.classList.toggle("on", k === at));
  rows[at]?.scrollIntoView({ block: "nearest" });
}
function visit(k: number): void {
  const hit = hits[k];
  if (!hit) return;
  closeGoto();
  pickOnly(hit.file);
}

export function mountGoto(): void {
  const top = el("div", "fe-goto-line"),
    close = commandButton("page-find-close", "icon");
  close.tabIndex = -1;
  what.type = "text";
  what.autocomplete = "off";
  what.dataset["1pIgnore"] = "";
  what.placeholder = "页的标题或名字";
  what.setAttribute("aria-label", what.placeholder);
  top.append(what, close);
  card.append(top, trouble, list);
  document.getElementById("fe")!.append(card);
  what.oninput = () => search();
  card.onkeydown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.isComposing) return;
    e.stopPropagation();
    if (e.key === "Enter") visit(at);
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) {
      e.preventDefault();
      at = (at + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      light();
    }
  };
  document.addEventListener("deck:dirty", () => gotoOpen() && search(hits[at]?.file));
}
