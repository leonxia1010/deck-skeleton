import { type CommandId, commandOf, idle, perform, tipOf } from "./commands.ts";
import { el } from "./dom.js";
import { icon, type IconName } from "./icons.ts";

type Face = "icon" | "text" | "both" | "bare";

export function commandButton(
  id: CommandId,
  face: Face,
  text = commandOf(id).name[0],
  look = "",
): HTMLButtonElement {
  const { icon: picture, menu } = commandOf(id),
    button = el(
      "button",
      ["fe-b", face === "icon" || face === "bare" ? "fe-square" : "", look]
        .filter(Boolean)
        .join(" "),
    ) as HTMLButtonElement;
  if (picture && (face === "icon" || face === "both")) button.append(icon(picture));
  if (face === "text" || face === "both") button.append(el("span", "fe-face", text));
  if (menu && face !== "icon" && face !== "bare") button.append(icon("caret"));
  button.type = "button";
  button.dataset.cmd = id;
  button.title = tipOf(id);
  button.setAttribute("aria-label", button.title);
  button.onmousedown = e => e.preventDefault();
  button.onclick = () => perform(id, { at: button });
  dress(button);
  return button;
}
export function dropdown(id: CommandId, picture?: IconName): HTMLButtonElement {
  const button = commandButton(id, picture ? "bare" : "icon", undefined, "fe-drop");
  button.append(...(picture ? [icon(picture)] : []), icon("caret"));
  return button;
}
export function relabel(button: HTMLElement, text: string): void {
  button.querySelector(".fe-face")!.textContent = text;
}

function dress(button: HTMLButtonElement): void {
  const id = button.dataset.cmd as CommandId;
  button.disabled = idle(id);
  button.classList.toggle("on", commandOf(id).on?.() ?? false);
}
export function marks(): void {
  document
    .querySelectorAll<HTMLButtonElement>(
      "#fe .fe-b[data-cmd], #fe-banner .fe-b[data-cmd], #fe-bar .fe-b[data-cmd]",
    )
    .forEach(dress);
}
