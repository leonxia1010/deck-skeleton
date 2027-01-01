import { homeKey, pageFile, slide, whereOf } from "./address.js";
import { dirtyState } from "./chrome.ts";
import { served } from "./doc.js";
import { el } from "./dom.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { pageMarks, paint, rowMenu, rowOf } from "./pages.js";
import { partsNow } from "./sections.ts";
import { count } from "./threads.js";
import { closeOverview, editing, go, ui } from "./ui.ts";
import {
  addTake,
  dropTake,
  groupAt,
  lookAt,
  readied,
  saidOf,
  useTake,
  type Variant,
} from "./variants.ts";

const board = el("div");
board.id = "fe-over";
let due = 0,
  takesOf: string | null = null;

export function titleOf(page: HTMLElement): string {
  return (
    page.querySelector('.b[data-id="title"]')?.textContent?.trim() || (page.dataset.page ?? "")
  );
}
function tile(page: HTMLElement, index: number): HTMLElement {
  const said = count(page.dataset.page),
    marks = pageMarks(page),
    foot = el("span", "fe-tile-foot"),
    picture = el("span", "fe-fr");
  const button = Object.assign(el("button", "fe-tile") as HTMLButtonElement, { _s: page });
  button.type = "button";
  button.classList.toggle("cur", index === host.current().index);
  button.classList.toggle("off", !host.inVersion(page));
  button.classList.toggle("dirty", !!dirtyState().pages[homeKey(whereOf(page))]);
  if (said) button.dataset.c = said;
  marks.querySelector(".fe-said-count")!.lastChild!.textContent = said || "";
  picture.style.aspectRatio = host.deck.size.join("/");
  picture.inert = true;
  button.append(picture, foot);
  paint(button);
  foot.append(
    el("b", "", `${index + 1}`),
    el("span", "fe-tile-name", titleOf(picture.querySelector(".slide"))),
    marks,
  );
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
  const pages = host.list(),
    all = pages.map(tile);
  const sections = served
    ? partsNow().map(part => ({ name: part.name, pages: part.pages.map(({ name }) => name) }))
    : (host.deck.sections ?? []);
  const parts = sections
    .map(({ name, pages: names }) => {
      const mine = pages.filter(page => names.includes(page.dataset.page!));
      return { name, at: pages.indexOf(mine[0]!), count: mine.length };
    })
    .filter(({ name, at }) => name !== null && at >= 0);
  return all.flatMap((node, k) => {
    const part = parts.find(({ at }) => at === k);
    if (!part) return [node];
    const head = el("h3", "fe-over-section", part.name);
    head.append(el("span", "", `${part.count}`));
    return [head, node];
  });
}
function word(text: string, tip: string, run: () => void): HTMLButtonElement {
  const button = el("button", "fe-b", text) as HTMLButtonElement;
  button.type = "button";
  button.title = tip;
  button.onclick = run;
  return button;
}
function take(page: string, { n, file }: Variant, use: number): HTMLElement {
  const tile = Object.assign(el("div", "fe-tile fe-take"), {
      _s: slide({ file }, host.current().lang),
      _take: true,
    }),
    picture = el("button", "fe-fr") as HTMLButtonElement,
    foot = el("span", "fe-tile-foot"),
    about = saidOf(page, n);
  tile.dataset.n = `${n}`;
  tile.classList.toggle("cur", n === use);
  picture.type = "button";
  picture.title = `看方案 ${n}，能在上面改`;
  picture.style.aspectRatio = host.deck.size.join("/");
  picture.onclick = () => {
    closeOverview();
    void lookAt(file);
  };
  tile.append(picture, foot);
  if (about?.note) tile.append(el("span", "fe-tile-note", about.note));
  if (about?.made) tile.append(el("span", "fe-tile-made", about.made));
  foot.append(
    el("span", "fe-tile-name", `方案 ${n}`),
    ...(n === use
      ? [el("span", "fe-using", "正在用")]
      : [
          word("用这个", "放映和导出都用这个方案", () => void useTake(page, n)),
          word("删掉", "删掉这个方案，点错了能撤销", () => void dropTake(page, n)),
        ]),
  );
  if (readied(file)) paint(tile);
  else
    void lookAt(file, false).then(said =>
      said ? picture.replaceChildren(el("span", "fe-trouble", said)) : redraw(),
    );
  return tile;
}
function takes(page: string): HTMLElement[] {
  const { use, all } = groupAt(page) ?? { use: 1, all: [{ n: 1, file: page }] },
    number = host.list().findIndex(sec => pageFile(sec.dataset.file!) === page) + 1;
  const head = el("h3", "fe-over-section", `第 ${number} 页`),
    more = el("button", "fe-tile fe-add-take") as HTMLButtonElement;
  more.type = "button";
  more.title = "照正在用的这个再加一个方案";
  more.append(icon("plus"), el("span", "", "加一个方案"));
  more.style.aspectRatio = host.deck.size.join("/");
  more.onclick = () => void addTake(page);
  return [head, ...all.map(v => take(page, v, use)), more];
}
export function openTakes(page: string): void {
  takesOf = page;
  go({ at: "over" });
}
export function drawOverview(): void {
  const on = ui.view.at === "over",
    fresh = !board.childElementCount,
    { scrollTop } = board;
  if (!on) takesOf = null;
  board.classList.toggle("fe-takes-board", takesOf !== null);
  board.replaceChildren(...(!on ? [] : takesOf === null ? tiles() : takes(takesOf)));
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
  for (const news of [
    "deck:show",
    "deck:version",
    "deck:swap",
    "deck:comments",
    "deck:dirty",
    "deck:takes",
  ])
    document.addEventListener(news, redraw);
}
