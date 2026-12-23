import { nodeAt, nodeOf } from "./address.js";
import { select } from "./canvas.js";
import { el } from "./dom.js";
import { showAt, type Where } from "./ui.ts";

export type Spot = Where & { readonly lang: string; readonly id: string; readonly cell?: readonly number[] | null };

const SETTLED = 100;

export function pointAt(spot: Spot, picking: boolean): void {
  showAt(spot, spot.lang);
  select(picking ? nodeAt(spot) : null);
  setTimeout(() => flash(nodeOf(spot) ?? nodeAt(spot)), SETTLED);
}
function flash(node: Element | null): void {
  if (!node) return;
  const { left, top, width, height } = node.getBoundingClientRect(), light = el("div", "fe-flash");
  Object.assign(light.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  document.body.append(light);
  setTimeout(() => light.remove(), 1000);
}
