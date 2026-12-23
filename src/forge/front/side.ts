import { comments, commentTools, drawComments } from "./comment-list.ts";
import { el, t } from "./dom.js";
import { action } from "./fields.ts";
import { history } from "./history.js";
import { icon } from "./icons.ts";
import { drawFormat } from "./props.ts";
import { closeSide, editing, flipSide, ui } from "./ui.ts";

export const panel: HTMLElement = el("div");
panel.id = "rv";
const card = el("div", "fe-card"), head = el("div", "fe-side-head"), body = el("div", "rv-marks");

export function mountSide(side: HTMLElement): void {
  side.append(card);
}
export function seatPanel(inCard: boolean): void {
  (inCard ? card : document.body).append(panel);
}
const title = (words: string) => [el("b", "fe-title", words), el("span", "fe-gap")];
export function drawSide(): void {
  const { side } = ui, about = side === "comments", content = about ? comments : body;
  if (!side) return;
  const close = action(icon("close"), () => (editing() ? flipSide(side) : closeSide()), t("收起", "Close"), "fe-square");
  head.dataset.panel = side;
  head.replaceChildren(...(about ? commentTools() : title(side === "format" ? "属性" : t("改动历史", "History"))), close);
  if (content.parentNode !== panel) panel.replaceChildren(content);
  if (editing()) card.prepend(head);
  else panel.prepend(head);
  panel.classList.toggle("fe-comments", about);
  if (about) drawComments();
  else {
    body.replaceChildren();
    if (side === "format") drawFormat(body);
    else history(body);
  }
}
