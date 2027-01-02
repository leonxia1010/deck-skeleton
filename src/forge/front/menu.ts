import type { CommandId } from "./commands.ts";
import { el } from "./dom.js";
import { icon, type IconName } from "./icons.ts";

export type Spot = HTMLElement | { readonly x: number; readonly y: number };
export type Choice = {
  readonly label: string;
  readonly id?: CommandId | undefined;
  readonly icon?: IconName;
  readonly key?: string;
  readonly tip?: string | undefined;
  readonly swatch?: string;
  readonly font?: string;
  readonly ticked?: boolean;
  readonly on?: boolean;
  readonly off?: boolean;
  readonly faint?: boolean;
  readonly danger?: true;
  readonly sure?: string;
  readonly sub?: readonly Item[];
  readonly run?: (at: Spot) => void;
};
export type Item =
  | "-"
  | { readonly title: string }
  | { readonly swatches: readonly Choice[] }
  | Choice;

export const pick = (
  id: CommandId | undefined,
  label: string,
  chosen: boolean,
  run: () => void,
  more: Partial<Choice> = {},
): Choice => ({ id, label, ticked: chosen, on: chosen, run: () => chosen || run(), ...more });

const EDGE = 8;
const popup: HTMLElement = el("div", "fe-menu"),
  sub: HTMLElement = el("div", "fe-menu");
popup.id = "fe-pop";
sub.id = "fe-sub";
let anchor: Spot | null = null,
  from: Element | null = null;

export function menuOpen(): boolean {
  return popup.classList.contains("open");
}
export function closeMenu(): void {
  if (anchor instanceof HTMLElement) anchor.classList.remove("open");
  if (inMenu(document.activeElement)) {
    if (from instanceof HTMLElement && from !== document.body) from.focus();
    else (document.activeElement as HTMLElement).blur();
  }
  anchor = null;
  closeSub();
  popup.classList.remove("open");
}
export const inMenu = (at: Element | null) => popup.contains(at) || sub.contains(at);
function closeSub(): void {
  sub.classList.remove("open");
  popup.querySelector(".open")?.classList.remove("open");
}

export function openMenu(at: Spot, items: readonly Item[]): void {
  const again = at instanceof HTMLElement && at === anchor;
  closeMenu();
  if (again) return;
  anchor = at;
  fill(popup, items, at);
  popup.classList.add("open");
  popup.style.maxHeight = "";
  if (at instanceof HTMLElement) at.classList.add("open");
  seatPopup(at);
  if (document.activeElement === at) step("ArrowDown");
  popup.querySelector(".fe-ticked")?.scrollIntoView({ block: "nearest" });
}
function seatPopup(at: Spot): void {
  if (!(at instanceof HTMLElement)) return seat(popup, at.x, at.y, at.y);
  const { left, right, top, bottom } = at.getBoundingClientRect();
  seat(
    popup,
    left + popup.offsetWidth > innerWidth - EDGE
      ? Math.min(innerWidth - EDGE, right) - popup.offsetWidth
      : left,
    bottom + 5,
    top - 6,
  );
}
function seat(menu: HTMLElement, x: number, below: number, above: number): void {
  const height = menu.offsetHeight,
    fits = below + height <= innerHeight - EDGE;
  menu.style.left = `${Math.max(EDGE, Math.min(x, innerWidth - EDGE - menu.offsetWidth))}px`;
  menu.style.top = `${fits ? below : Math.max(EDGE, above - height)}px`;
}
function openSub(row: HTMLElement, items: readonly Item[], at: Spot): void {
  if (row.classList.contains("open")) return;
  closeSub();
  row.classList.add("open");
  fill(sub, items, at);
  sub.classList.add("open");
  seatSub(row);
}
function seatSub(row: HTMLElement): void {
  const { left, right, top } = row.getBoundingClientRect(),
    side =
      right + EDGE + sub.offsetWidth > innerWidth - EDGE
        ? left - sub.offsetWidth - EDGE
        : right + EDGE;
  seat(
    sub,
    side,
    Math.max(EDGE, Math.min(innerHeight - EDGE - sub.offsetHeight, top - 9)),
    innerHeight - EDGE,
  );
}

function fill(menu: HTMLElement, items: readonly Item[], at: Spot): void {
  menu.replaceChildren(
    ...items.map(item =>
      item === "-"
        ? el("hr")
        : "title" in item
          ? el("h4", "", item.title)
          : "swatches" in item
            ? grid(item.swatches, at)
            : choice(menu, item, at),
    ),
  );
}
function grid(swatches: readonly Choice[], at: Spot): HTMLElement {
  const box = el("div", "fe-swatches");
  for (const { label, swatch, on, run } of swatches) {
    const button = el("button", `fe-swatch${on ? " on" : ""}`) as HTMLButtonElement;
    button.type = "button";
    button.title = label;
    button.style.background = swatch ?? "";
    button.onmousedown = e => e.preventDefault();
    button.onclick = () => {
      closeMenu();
      run?.(at);
    };
    box.append(button);
  }
  return box;
}
function choice(menu: HTMLElement, item: Choice, at: Spot): HTMLElement {
  const row = el(
    "button",
    [
      "fe-mi",
      item.danger && "fe-danger",
      item.faint && "fe-faint",
      item.ticked && "fe-ticked",
      item.on && "on",
    ]
      .filter(Boolean)
      .join(" "),
  ) as HTMLButtonElement;
  const label = el("span", "fe-ml", item.label),
    tail = el("span", "fe-mr");
  if (item.font) label.style.font = item.font;
  if (item.icon) row.append(icon(item.icon));
  if (item.swatch !== undefined) {
    const dot = el("i", "fe-dot");
    dot.style.background = item.swatch;
    row.append(dot);
  }
  if (item.key) tail.append(el("kbd", "", item.key));
  if (item.ticked) tail.append(icon("tick"));
  if (item.sub) {
    row.ariaHasPopup = "menu";
    tail.append(icon("next"));
  }
  row.append(label, tail);
  if (item.tip && !item.sub) {
    row.title = item.tip;
    row.ariaLabel = item.label;
  }
  if (item.id) row.dataset.cmd = item.id;
  row.type = "button";
  row.disabled = !!item.off;
  row.onmousedown = e => e.preventDefault();
  row.onpointerenter = () => {
    if (item.sub) openSub(row, item.sub, at);
    else if (menu === popup) closeSub();
  };
  row.onclick = () => {
    if (item.sub) {
      openSub(row, item.sub, at);
      if (document.activeElement === row)
        sub.querySelector<HTMLButtonElement>(".fe-mi:not(:disabled)")?.focus();
      return;
    }
    if (item.sure && label.textContent !== item.sure) {
      label.textContent = item.sure;
      row.classList.add("fe-sure");
      if (menu === popup) seatPopup(at);
      else seatSub(popup.querySelector<HTMLElement>(".fe-mi.open")!);
      return;
    }
    closeMenu();
    item.run?.(at);
  };
  return row;
}

export function step(key: string): void {
  const now = document.activeElement as HTMLElement,
    inside = inMenu(now),
    menu = sub.contains(now) ? sub : popup;
  if (!inside) from = now;
  else if (!now.matches(".fe-swatch") && key === "ArrowRight")
    return now.ariaHasPopup ? now.click() : undefined;
  else if (!now.matches(".fe-swatch") && key === "ArrowLeft") {
    if (menu === popup) return;
    popup.querySelector<HTMLElement>(".fe-mi.open")!.focus();
    return closeSub();
  }
  const by = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1,
    rows = [...menu.querySelectorAll<HTMLButtonElement>(".fe-mi:not(:disabled), .fe-swatch")],
    at = rows.indexOf(now as HTMLButtonElement);
  rows[at < 0 ? (by > 0 ? 0 : rows.length - 1) : (at + by + rows.length) % rows.length]?.focus();
}

export function mountMenu(): void {
  if (popup.isConnected) return;
  document.body.append(popup, sub);
  for (const menu of [popup, sub])
    menu.addEventListener("touchstart", (e: Event) => e.stopPropagation(), { passive: true });
  document.addEventListener("mousedown", e => {
    const at = e.target as Node;
    if (
      popup.contains(at) ||
      sub.contains(at) ||
      (anchor instanceof HTMLElement && anchor.contains(at))
    )
      return;
    closeMenu();
  });
}
