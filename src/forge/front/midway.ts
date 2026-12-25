import { boxOpen } from "./comment-box.ts";
import { typed } from "./comments.ts";
import { busy, unsaved } from "./doc.js";
import { menuOpen } from "./menu.ts";
import { modalOpen } from "./modal.ts";
import { ui } from "./ui.ts";

const BREATH = 1500;
let pressed = false, last = -Infinity;
export function mountMidway(): void {
  const hold = (kinds: readonly string[], held: (e: PointerEvent) => boolean) => kinds.forEach(kind => addEventListener(kind, e => void (pressed = held(e as PointerEvent)), true));
  hold(["pointerdown"], () => true);
  hold(["pointermove"], e => e.buttons > 0);
  hold(["pointerup", "dragend", "drop"], () => false);
  hold(["pointercancel"], e => e.pointerType === "mouse");
  for (const kind of ["pointerdown", "pointerup", "click", "keydown"]) addEventListener(kind, () => void (last = performance.now()), true);
}

const inField = () => !!document.activeElement?.matches("input,textarea,select,[contenteditable]"), unfinished = () => typed() || unsaved() > 0;
export const restingInField = () => inField() && !unfinished();
export function midway(): boolean {
  const presenting = ui.view.at === "show" && ui.view.from === "edit", justNow = performance.now() - last < BREATH;
  return pressed || justNow || inField() || presenting || modalOpen() || menuOpen() || boxOpen() || ui.asking || ui.mode.is !== "idle" || busy() || unfinished();
}
