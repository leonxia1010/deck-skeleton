import { whereKey, whereOf } from "./address.js";
import { dirtyState } from "./chrome.ts";
import { el } from "./dom.js";
import * as host from "./host.ts";
import { pageMarks, paint, rowMenu, rowOf } from "./pages.js";
import { count } from "./threads.js";
import { closeOverview, editing, ui } from "./ui.ts";

const board = el("div");
board.id = "fe-over";
let due = 0;

function titleOf(page: HTMLElement): string {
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
export function drawOverview(): void {
  const on = ui.view.at === "over", fresh = !board.childElementCount, { scrollTop } = board;
  board.replaceChildren(...(on ? host.list().map(tile) : []));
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
