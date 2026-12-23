import { commandButton } from "./buttons.ts";
import { refresh } from "./chrome.ts";
import { el } from "./dom.js";
import { icon } from "./icons.ts";
import { flipSide, openSide, type Panel, ui } from "./ui.ts";

const TABS: readonly (readonly [Panel, string])[] = [
  ["format", "属性"],
  ["comments", "批注"],
  ["history", "历史"],
];
const card = el("div", "fe-card"), head = el("div", "fe-side-head");

export function mountSide(side: HTMLElement): void {
  card.append(head);
  side.append(card);
}
export function seatPanel(inCard: boolean): void {
  (inCard ? card : document.body).append(document.getElementById("rv")!);
}
export function drawTabs(): void {
  const x = el("button", "fe-b fe-square") as HTMLButtonElement;
  x.title = "收起右栏";
  x.append(icon("close"));
  x.onclick = () => ui.side && flipSide(ui.side);
  head.replaceChildren(
    ...TABS.map(([panel, name]) => {
      const tab = el("button", `fe-tab${panel === ui.side ? " on" : ""}`, name) as HTMLButtonElement;
      tab.onclick = () => {
        openSide(panel);
        refresh();
      };
      return tab;
    }),
    el("span", "fe-gap"),
    x,
  );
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
