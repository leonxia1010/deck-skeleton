import { commandButton } from "./buttons.ts";
import { comments, commentTools, drawComments } from "./comment-list.ts";
import { el, t } from "./dom.js";
import { action } from "./fields.ts";
import { history } from "./history.js";
import { icon } from "./icons.ts";
import { drawFormat } from "./props.js";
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

const GROUPS = [
  ["字", ["text-bold", "text-italic", "text-underline", "text-superscript", "text-link-add", "text-color-menu", "text-color-clear"]],
  ["段落", ["text-add-paragraph-button", "text-del-paragraph-button"]],
  ["填充", ["fill-menu"]],
  ["对齐", ["align-menu"]],
  ["图片", ["image-replace-button"]],
  ["表格", ["table-row-add-typing", "table-row-del-typing"]],
] as const;
export function commandGroups(): HTMLElement {
  const all = el("div", "fe-groups");
  for (const [name, ids] of GROUPS) {
    const group = el("div", "fe-group");
    group.append(el("span", "fe-group-name", name), ...ids.map(id => commandButton(id, "both")));
    all.append(group);
  }
  return all;
}
