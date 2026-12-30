import { commandButton } from "./buttons.ts";
import { canFlip, compareBar } from "./compare.ts";
import { el, t } from "./dom.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { followers, layerTitle } from "./pages.js";
import { editing, inMaster, ui } from "./ui.ts";
import { groupHere, takesBar } from "./variants.ts";

export type Way = readonly [label: string, run: () => void];
type Standing = { readonly text: string; readonly way: Way; readonly bad: boolean };
type Outside = { readonly text: string; readonly way: Way };
export const MV_NO = "母版视图里不能用，按 M 回到普通视图";

const banner = el("div");
banner.id = "fe-banner";
let warning: { readonly text: string; readonly way: Way | undefined } | null = null,
  barred: (() => string | null) | null = null,
  unkept: Outside | null = null,
  outside: Outside | null = null,
  standing: (() => Standing) | null = null,
  drawn: readonly [string, unknown] | null = null;

export function say(text: string, way?: Way, ms = way ? 5500 : 4000): void {
  host.toast(text, ms);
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
export function explain(why: () => string | null): void {
  barred = why;
  drawBanner();
}
export function tellUnkept(news: Outside | null): void {
  unkept = news;
  drawBanner();
}

export function tellOutside(news: Outside | null): void {
  if (outside?.text === news?.text) return;
  outside = news;
  drawBanner();
}

export function stand(now: () => Standing): void {
  standing = now;
  drawBanner();
}
export function belowBanner(): number {
  const { bottom, height } = banner.getBoundingClientRect();
  return !editing() && height ? bottom + 8 : 0;
}

export function drawBanner(): void {
  if (standing) {
    const { text, way, bad } = standing();
    banner.classList.add("open");
    banner.classList.toggle("fe-warning", bad);
    return kept(text, way[0], () => drawStanding(text, way, bad));
  }
  const { view } = ui,
    shut = barred?.() ?? null,
    said = editing()
      ? warning
      : (unkept ?? (shut === null ? null : { text: shut, way: undefined }));
  const comparing = said === null && canFlip(),
    waiting = said === null && !comparing && editing() ? outside : null;
  const takes =
    said === null && !comparing && waiting === null && view.at === "edit" ? groupHere() : undefined;
  banner.classList.toggle(
    "open",
    said !== null || comparing || waiting !== null || takes !== undefined || inMaster(),
  );
  banner.classList.toggle("fe-comparing", comparing);
  banner.classList.toggle("fe-warning", said !== null);
  if (said) return kept(said.text, said.way, drawWarning);
  if (waiting) return kept(waiting.text, waiting.way, drawOutside);
  drawn = null;
  if (comparing) return banner.replaceChildren(...compareBar());
  if (takes) return banner.replaceChildren(...takesBar(takes));
  if (view.at !== "master") return banner.replaceChildren();
  const { el: layer } = host.current(),
    count = followers(layer);
  banner.replaceChildren(
    el(
      "span",
      "fe-said",
      `在改${layerTitle(layer)}，${count ? `${count} 页跟着变` : "还没有页在用"}`,
    ),
    commandButton("master-leave", "text", `回到第 ${view.back.index + 1} 页`),
  );
}
function kept<T>(text: string, way: T, draw: (text: string, way: T) => void): void {
  if (drawn && drawn[0] === text && drawn[1] === way) return;
  drawn = [text, way];
  draw(text, way);
}
function drawStanding(text: string, [label, run]: Way, bad: boolean): void {
  const go = el("button", "fe-b fe-main", label) as HTMLButtonElement;
  go.title = t("把写好的批注存成一个文件，发回去", "Save your comments as a file to send back");
  go.onclick = run;
  banner.replaceChildren(...(bad ? [icon("warning")] : []), el("span", "fe-said", text), go);
}
function drawOutside(text: string, [label, run]: Way): void {
  const go = el("button", "fe-b fe-main", label) as HTMLButtonElement;
  go.onclick = run;
  banner.replaceChildren(el("span", "fe-said", text), go);
}
function drawWarning(text: string, way: Way | undefined): void {
  const x = el("button", "fe-b fe-square") as HTMLButtonElement,
    go = el("button", "fe-b fe-main", way?.[0]) as HTMLButtonElement;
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
