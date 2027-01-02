import { el, t } from "./dom.js";
import { icon } from "./icons.ts";

const TALLEST = 96;
export type Field = {
  readonly area: HTMLTextAreaElement;
  readonly send: HTMLButtonElement;
  readonly composing: () => boolean;
};

export function hinted({ area, send }: Pick<Field, "area" | "send">, hint: string): void {
  area.placeholder = hint;
  send.title = t("发出（回车）", "Send (Enter)");
}
export function field(
  hint: string,
  value: string,
  hear: (text: string) => void,
  say: (text: string, at: HTMLElement) => void,
): Field {
  const area = el("textarea") as HTMLTextAreaElement,
    send = el("button", "fe-b fe-square fe-send") as HTMLButtonElement;
  let composing = false;
  const fit = () => {
    area.style.height = "auto";
    area.style.height = `${Math.min(area.scrollHeight, TALLEST)}px`;
    area.style.overflowY = area.scrollHeight > TALLEST ? "auto" : "hidden";
    send.disabled = !area.value.trim();
  };
  const go = () => area.value.trim() && say(area.value.trim(), send);
  area.rows = 1;
  hinted({ area, send }, hint);
  area.value = value;
  area.oninput = () => {
    fit();
    hear(area.value);
  };
  area.addEventListener("compositionstart", () => (composing = true));
  area.addEventListener("compositionend", () => (composing = false));
  area.onkeydown = e => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    e.stopPropagation();
    go();
  };
  send.type = "button";
  send.append(icon("up"));
  send.onmousedown = e => e.preventDefault();
  send.onclick = go;
  send.disabled = !value.trim();
  if (value) requestAnimationFrame(fit);
  return { area, send, composing: () => composing };
}
export function action(
  face: string | Node | readonly (string | Node)[],
  run: (at: HTMLButtonElement) => void,
  title = "",
  look = "",
): HTMLButtonElement {
  const button = el("button", `fe-b ${look}`) as HTMLButtonElement;
  button.type = "button";
  button.append(...[face].flat());
  if (title) button.title = title;
  button.onclick = () => run(button);
  return button;
}
