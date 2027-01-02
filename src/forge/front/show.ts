import { commandButton, marks, relabel } from "./buttons.ts";
import { commandOf, type CommandId, drawnKey, perform, tipOf } from "./commands.ts";
import { local } from "./doc.js";
import { el, has, t } from "./dom.js";
import * as host from "./host.ts";
import { mountMenu } from "./menu.ts";
import { audienceName, languageName } from "./menus.ts";
import { mountModal } from "./modal.ts";
import { belowBanner, drawBanner } from "./notice.ts";
import { keptTextInTab, keepTextInTab } from "./session.ts";
import { panel } from "./side.ts";
import { editing, ui } from "./ui.ts";

const OWN = "#fe-bar,#fe-over,#fe-banner,#fe-modal,.fe-menu,#rv,.fe-cbox,.fe-pins,#nt";
const HINTED = "deck-forge-touch";

const bar: HTMLElement = el("div"),
  page = el("span", "fe-count"),
  jumpBox = el("div");
bar.id = "fe-bar";
jumpBox.id = "fe-jump";

function turner(id: "lang-switch" | "audience-switch"): HTMLButtonElement {
  const button = commandButton(id, "text");
  button.querySelector(".fe-i-caret")!.remove();
  button.onclick = () => perform(id);
  return button;
}
function build() {
  const language = turner("lang-switch"),
    audience = turner("audience-switch"),
    notes = commandButton("notes-toggle", "icon"),
    exit = commandButton("show-exit", "text"),
    line = () => el("i", "fe-vr");
  bar.append(
    commandButton("show-prev", "icon"),
    page,
    commandButton("show-next", "icon"),
    line(),
    commandButton("view-overview", "icon"),
    commandButton("comment-panel-toggle", "icon"),
    notes,
    line(),
    language,
    audience,
    line(),
    commandButton("show-fullscreen", "icon"),
    commandButton("view-shortcuts", "icon"),
    exit,
  );
  return { language, audience, notes, exit };
}
let parts: ReturnType<typeof build> | null = null;

export function drawBar(): void {
  if (!parts) return;
  const { index, lang } = host.current(),
    version = host.version(),
    { language, audience, notes, exit } = parts;
  page.textContent = `${index + 1} / ${host.list().length}`;
  language.hidden = host.deck.langs.length < 2;
  relabel(language, languageName(lang));
  audience.hidden = !version || host.versionsHere().length < 2;
  if (version) relabel(audience, audienceName(version));
  (language.previousElementSibling as HTMLElement).hidden = language.hidden && audience.hidden;
  notes.hidden = !host.canShowNotes();
  exit.hidden = !local;
  bar.querySelectorAll<HTMLElement>("[data-cmd]").forEach(button => {
    const id = button.dataset.cmd as CommandId,
      key = drawnKey(id);
    button.title = t(tipOf(id), commandOf(id).name[1] + (key && ` (${key})`));
    button.setAttribute("aria-label", button.title);
  });
  marks();
  drawBanner();
}

export function showRoom(): host.Box {
  const { clientWidth: w, clientHeight: h } = document.documentElement,
    room = { x: 0, y: 0, w, h },
    notes = document.querySelector("#nt.open");
  if (has("bare")) return room;
  if (ui.side) {
    const { left, top } = panel.getBoundingClientRect();
    if (left > 1) room.w = left - 8;
    else room.h = top;
  }
  if (notes) room.h = Math.min(room.h, notes.getBoundingClientRect().top - 10);
  if (host.deck.review) {
    room.y = belowBanner();
    room.h -= room.y;
  }
  return room;
}

let typed = "",
  waiting = 0;
export function jumping(): boolean {
  return typed !== "";
}
export function typeDigit(digit: string): void {
  typed = (typed + digit).slice(0, 3);
  jumpBox.textContent = t(`第 ${typed} 页，按回车跳过去`, `Slide ${typed}, press Enter to go`);
  jumpBox.classList.add("open");
  clearTimeout(waiting);
  waiting = window.setTimeout(stopJump, 3000);
}
export function stopJump(): void {
  typed = "";
  clearTimeout(waiting);
  jumpBox.classList.remove("open");
}
export function jump(): void {
  const to = Number(typed) - 1;
  stopJump();
  host.show(to);
}

export function hintTouch(): void {
  if (!matchMedia("(hover:none)").matches) return;
  if (keptTextInTab(HINTED)) return;
  keepTextInTab(HINTED, "1");
  host.toast(t("左右滑翻页，也可以点屏幕两边", "Swipe, or tap the sides, to turn slides"), 3000);
}

export function mountShow(): void {
  parts = build();
  document.body.append(bar, jumpBox);
  mountMenu();
  mountModal();
  document.addEventListener(
    "touchstart",
    e => {
      if (editing() || (e.target as Element).closest(OWN)) e.stopPropagation();
    },
    { passive: true },
  );
  host.whenReady(drawBar);
}
