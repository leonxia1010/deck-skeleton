import { commandButton } from "./buttons.ts";
import { canFlip, compareBar } from "./compare.ts";
import { el, t } from "./dom.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { followers, layerTitle } from "./pages.js";
import { editing, inMaster, ui } from "./ui.ts";

type Way = readonly [label: string, run: () => void];
export const MV_NO = "母版视图里不能用，按 M 回到普通视图";

const banner = el("div");
banner.id = "fe-banner";
let warning: { readonly text: string; readonly way: Way | undefined } | null = null, barred: string | null = null;

export function say(text: string, way?: Way): void {
  host.toast(text, way ? 5500 : 4000);
  if (!way) return;
  const button = el("button", "fe-way", way[0]);
  button.onmousedown = (e: Event) => e.preventDefault();
  button.onclick = () => {
    host.toast("", 1);
    way[1]();
  };
  document.getElementById("toast")!.append(button);
}
export function warn(text: string, way?: Way): void {
  if (!editing()) return host.toast(text, 8000);
  warning = { text, way };
  drawBanner();
}
export function clearWarning(): void {
  warning = null;
  drawBanner();
}
export function explain(why: string): void {
  barred = why;
  drawBanner();
}

export function drawBanner(): void {
  const { view } = ui, said = editing() ? warning : barred === null ? null : { text: barred, way: undefined };
  const comparing = said === null && canFlip();
  banner.classList.toggle("open", said !== null || comparing || inMaster());
  banner.classList.toggle("fe-comparing", comparing);
  banner.classList.toggle("fe-warning", said !== null);
  if (said) return drawWarning(said.text, said.way);
  if (comparing) return banner.replaceChildren(...compareBar());
  if (view.at !== "master") return banner.replaceChildren();
  const { el: layer } = host.current(), count = followers(layer);
  banner.replaceChildren(
    el("span", "fe-said", `在改${layerTitle(layer)}，${count ? `${count} 页跟着变` : "还没有页在用"}`),
    commandButton("master-leave", "text", `回到第 ${view.back.index + 1} 页`),
  );
}
function drawWarning(text: string, way: Way | undefined): void {
  const x = el("button", "fe-b fe-square") as HTMLButtonElement, go = el("button", "fe-b fe-main", way?.[0]) as HTMLButtonElement;
  x.title = t("关掉", "Close");
  x.append(icon("close"));
  x.onclick = () => {
    barred = null;
    clearWarning();
  };
  go.onclick = () => {
    clearWarning();
    way?.[1]();
  };
  banner.replaceChildren(icon("warning"), el("span", "fe-said", text), ...(way ? [go] : []), x);
}

export function mountNotice(): void {
  document.body.append(banner);
  banner.addEventListener("touchstart", (e: Event) => e.stopPropagation(), { passive: true });
}
