import { refsShown } from "./ask.ts";
import { boxTarget } from "./comment-box.ts";
import { changedHere } from "./comment-list.ts";
import { closeThread, desk, openThread, tabOf, threadOpen } from "./comments.ts";
import { el } from "./dom.js";
import { turnOf } from "./handoff.ts";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { pageBox, placeOf, type Rect, rectOf, type Thread } from "./place.ts";
import { closed, fresh, marksOf, msgs } from "./threads.js";
import { editing, ui } from "./ui.ts";

const SIZE = 24,
  EDGE = 9,
  GAP = 14,
  STEP = SIZE + 6;
const layer = el("div", "fe-pins"),
  marks = el("div"),
  pins = el("div");
layer.append(marks, pins);
let hot: string | null = null,
  pointed: Element | null = null,
  dragged: Rect | null = null;

export function pinsOn(): boolean {
  return editing() || ui.side !== null;
}
const here = () => {
  const { name, lang } = host.current();
  return (marksOf(name) as Thread[]).filter(thread => thread.lang === lang);
};
function shown(thread: Thread): boolean {
  if (thread.id === desk.open && threadOpen()) return true;
  if (closed(thread)) return desk.resolved;
  return turnOf(thread)?.is !== "done" || fresh(thread);
}

const css = ({ x, y, w, h }: Rect) => `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
function outline(rect: Rect | null, look = ""): HTMLElement[] {
  if (!rect?.w) return [];
  const mark = el("i", `fe-mark ${look}`);
  mark.style.cssText = css(rect);
  return [mark];
}
export function drawMarks(): void {
  if (!pinsOn()) return marks.replaceChildren();
  const open = threadOpen() ? desk.open : null,
    said = here().filter(({ id }) => id === open || id === hot),
    box = boxTarget();
  marks.replaceChildren(
    ...changedHere().flatMap(node => outline(rectOf(node), "fe-changed")),
    ...[...said, ...(box ? [box] : [])].flatMap(target => outline(placeOf(target))),
    ...[...refsShown(), ...(pointed ? [pointed] : [])].flatMap(node => outline(rectOf(node))),
    ...outline(dragged, "fe-dragged"),
  );
}
export function heat(id: string | null): void {
  hot = id;
  document
    .querySelectorAll<HTMLElement>("[data-thread]")
    .forEach(node => node.classList.toggle("fe-hot", node.dataset.thread === id));
  drawMarks();
}
export function point(node: Element | null): void {
  pointed = node;
  drawMarks();
}
export function drag(rect: Rect | null): void {
  dragged = rect;
  drawMarks();
}

export const meets = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export function words(): Rect[] {
  const range = document.createRange();
  return [...host.current().el.querySelectorAll(".tb, .cell")].flatMap(node => {
    range.selectNodeContents(node);
    return [...range.getClientRects()]
      .filter(r => r.width > 1)
      .map(r => ({ x: r.left - 4, y: r.top - 4, w: r.width + 8, h: r.height + 8 }));
  });
}
function seats(b: Rect, page: Rect): Rect[] {
  const x = b.w >= SIZE + 2 * GAP ? b.x + b.w - SIZE - GAP : b.x + (b.w - SIZE) / 2,
    middle = b.y + b.h / 2 - SIZE / 2;
  const row = (y: number) => [0, 1, 2].map(k => ({ x: x - k * STEP, y }));
  const above = Math.max(4, Math.min(GAP, b.y - page.y - SIZE - EDGE));
  return [
    ...row(b.y - SIZE - above),
    ...row(b.y + b.h + GAP),
    { x: b.x + b.w + GAP, y: middle },
    { x: b.x - SIZE - GAP, y: middle },
    ...row(b.y + GAP),
  ]
    .map(seat => ({ ...seat, w: SIZE, h: SIZE }))
    .filter(
      ({ x, y }) =>
        x >= page.x + EDGE &&
        y >= page.y + EDGE &&
        x + SIZE <= page.x + page.w - EDGE &&
        y + SIZE <= page.y + page.h - EDGE,
    );
}
function pin(thread: Thread, { x, y }: Rect): HTMLElement {
  const said = msgs(thread),
    who = (said[0]?.by ?? "").trim(),
    done = closed(thread),
    turn = turnOf(thread),
    on = thread.id === desk.open && threadOpen();
  const button = el(
    "button",
    [
      "fe-pin",
      tabOf(thread) === "ai" && "fe-ai",
      (turn?.is === "waiting" || turn?.is === "taken") && "fe-wait",
      done && "fe-done",
      on && "on",
      thread.id === hot && "fe-hot",
    ]
      .filter(Boolean)
      .join(" "),
  ) as HTMLButtonElement;
  button.dataset.thread = thread.id;
  button.style.cssText = `left:${x}px;top:${y}px`;
  button.title = (said[0]?.text ?? "").slice(0, 60);
  if (done) button.append(icon("tick"));
  else if (tabOf(thread) === "ai") button.append(icon("ask"));
  else if (who) button.append(who.slice(0, 1).toUpperCase());
  else button.append(icon("comment"));
  if (fresh(thread)) button.append(el("u"));
  button.onclick = () => (on ? closeThread() : openThread(thread.id));
  return button;
}
export function drawPins(): void {
  drawMarks();
  if (!pinsOn() || ui.view.at === "over") return pins.replaceChildren();
  const { x, y, k } = pageBox(),
    [w, h] = host.deck.size,
    page = { x, y, w: w * k, h: h * k },
    busy = words();
  let corner = 0;
  pins.replaceChildren(
    ...here()
      .filter(shown)
      .map(thread => {
        const target = placeOf(thread);
        const seat = target
          ? (seats(target, page).find(seat => !busy.some(other => meets(seat, other))) ?? {
              x: target.x + target.w - SIZE - GAP,
              y: target.y + GAP,
              w: SIZE,
              h: SIZE,
            })
          : {
              x: page.x + page.w - EDGE - SIZE - STEP * corner++,
              y: page.y + EDGE,
              w: SIZE,
              h: SIZE,
            };
        busy.push(seat);
        return pin(thread, seat);
      }),
  );
}

export function mountPins(): void {
  document.body.append(layer);
  layer.addEventListener("touchstart", (e: Event) => e.stopPropagation(), { passive: true });
  document.addEventListener("mouseover", e => {
    const over =
      (e.target as Element).closest<HTMLElement>("[data-thread]")?.dataset.thread ?? null;
    if (over !== hot) heat(over);
  });
}
