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
