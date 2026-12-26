import { whereKey, whereOf } from "./address.js";
import { dirtyState } from "./chrome.ts";
import { served } from "./doc.js";
import { el } from "./dom.js";
import * as host from "./host.ts";
import { pageMarks, paint, rowMenu, rowOf } from "./pages.js";
import { partsNow } from "./sections.ts";
import { count } from "./threads.js";
import { closeOverview, editing, ui } from "./ui.ts";

const board = el("div");
board.id = "fe-over";
let due = 0;

export function titleOf(page: HTMLElement): string {
  return page.querySelector('.b[data-id="title"]')?.textContent?.trim() || (page.dataset.page ?? "");
}
function tile(page: HTMLElement, index: number): HTMLElement {
  const said = count(page.dataset.page), marks = pageMarks(page), foot = el("span", "fe-tile-foot"), picture = el("span", "fe-fr");
  const button = Object.assign(el("button", "fe-tile") as HTMLButtonElement, { _s: page });
  button.type = "button";
  button.classList.toggle("cur", index === host.current().index);
  button.classList.toggle("off", !host.inVersion(page));
  button.classList.toggle("dirty", !!dirtyState().pages[whereKey(whereOf(page))]);
  if (said) button.dataset.c = said;
  marks.querySelector(".fe-said-count")!.lastChild!.textContent = said || "";
  picture.style.aspectRatio = host.deck.size.join("/");
  picture.inert = true;
  button.append(picture, foot);
  paint(button);
  foot.append(el("b", "", `${index + 1}`), el("span", "fe-tile-name", titleOf(picture.querySelector(".slide"))), marks);
  button.onclick = () => {
    closeOverview();
    host.show(index);
  };
  button.oncontextmenu = e => {
    e.preventDefault();
    if (editing()) rowMenu({ x: e.clientX, y: e.clientY }, rowOf(page));
  };
  return button;
}
function size(): void {
  const width = board.querySelector(".fe-fr")?.clientWidth;
  if (width) board.style.setProperty("--k", `${width / host.deck.size[0]}`);
}
function tiles(): HTMLElement[] {
  const pages = host.list(), all = pages.map(tile);
  const sections = served ? partsNow().map(part => ({ name: part.name, pages: part.pages.map(({ name }) => name) })) : (host.deck.sections ?? []);
  const parts = sections.map(({ name, pages: names }) => {
    const mine = pages.filter(page => names.includes(page.dataset.page!));
    return { name, at: pages.indexOf(mine[0]!), count: mine.length };
  }).filter(({ name, at }) => name !== null && at >= 0);
  return all.flatMap((node, k) => {
    const part = parts.find(({ at }) => at === k);
    if (!part) return [node];
    const head = el("h3", "fe-over-section", part.name);
    head.append(el("span", "", `${part.count}`));
    return [head, node];
  });
}
export function drawOverview(): void {
  const on = ui.view.at === "over", fresh = !board.childElementCount, { scrollTop } = board;
  board.replaceChildren(...(on ? tiles() : []));
  size();
  if (fresh) board.querySelector(".cur")?.scrollIntoView({ block: "center" });
  else board.scrollTop = scrollTop;
}
function redraw(): void {
  if (ui.view.at !== "over") return;
  clearTimeout(due);
  due = window.setTimeout(drawOverview);
}

export function mountOverview(): void {
  document.body.append(board);
  new ResizeObserver(size).observe(board);
  for (const news of ["deck:show", "deck:version", "deck:swap", "deck:comments", "deck:dirty"]) document.addEventListener(news, redraw);
}
