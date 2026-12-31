import { commandButton } from "./buttons.ts";
import { el } from "./dom.js";
import { icon } from "./icons.ts";

type Kind = "new-page" | "shortcuts" | "clash" | "export" | "return" | "web-source";
const veil = el("div");
veil.id = "fe-modal";
let shown: Kind | null = null,
  after: (() => void) | undefined,
  stays: (() => boolean) | undefined;

export function modalOpen(): boolean {
  return shown !== null;
}
export function shortcutsOpen(): boolean {
  return shown === "shortcuts";
}
export function closeModal(): void {
  shown = null;
  veil.classList.remove("open");
  veil.replaceChildren();
  const back = after;
  after = stays = undefined;
  back?.();
}
export function leaveModal(): void {
  if (!stays?.()) closeModal();
}
export function openModal(
  kind: Kind,
  title: string,
  build: (body: HTMLElement, foot: HTMLElement) => void,
  back?: () => void,
  staying?: () => boolean,
): void {
  shown = kind;
  after = back;
  stays = staying;
  const box = el("div", "fe-box"),
    head = el("h3", "", title),
    body = el("div", `fe-${kind}`),
    foot = el("div", "fe-foot");
  if (kind !== "clash" && kind !== "web-source") {
    const x = commandButton(
      kind === "shortcuts" ? "shortcuts-close" : "page-new-dialog-cancel",
      "bare",
    );
    x.classList.add("fe-x");
    x.append(icon("close"));
    head.append(x);
  }
  box.append(head, body, foot);
  veil.replaceChildren(box);
  veil.classList.add("open");
  build(body, foot);
  if (!foot.childElementCount) foot.remove();
}

export function mountModal(): void {
  document.body.append(veil);
  veil.addEventListener("mousedown", (e: Event) => {
    if (e.target === veil) leaveModal();
  });
  veil.addEventListener("touchstart", (e: Event) => e.stopPropagation(), { passive: true });
}
