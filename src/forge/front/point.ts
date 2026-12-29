import { nodeAt, nodeOf } from "./address.js";
import { select } from "./canvas.js";
import { el } from "./dom.js";
import * as host from "./host.ts";
import { versionName } from "./menus.ts";
import { say } from "./notice.ts";
import { pickOnly } from "./pages.js";
import { revealSide, showAt, type Where } from "./ui.ts";

export type Spot = Where & {
  readonly lang: string;
  readonly id: string;
  readonly cell?: readonly number[] | null;
};

const SETTLED = 100;

export function pointAt(spot: Spot, picking: boolean): void {
  showAt(spot, spot.lang);
  select(picking ? nodeAt(spot) : null);
  setTimeout(() => flash(nodeOf(spot) ?? nodeAt(spot)), SETTLED);
}
export function pointAtNote({ file, lang }: Spot, at: number): void {
  showAt({ file }, lang);
  pickOnly(file);
  select(null);
  if (!host.versionHasNotes()) {
    const others = host
      .versions()
      .filter(({ notes }) => notes !== false)
      .map(versionName)
      .join("、");
    return say(`这个版本不带讲稿${others && `，按 V 切到${others}能看到`}`);
  }
  revealSide("format");
  setTimeout(() => {
    const note = document.querySelector(`#rv [data-note="${at}"]`);
    note?.scrollIntoView({ block: "nearest" });
    flash(note);
  }, SETTLED);
}
function flash(node: Element | null): void {
  if (!node) return;
  const { left, top, width, height } = node.getBoundingClientRect(),
    light = el("div", "fe-flash");
  Object.assign(light.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
  });
  document.body.append(light);
  setTimeout(() => light.remove(), 1000);
}
