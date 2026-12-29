import { el } from "./dom.js";
import * as host from "./host.ts";
import { commit } from "./text.js";
import { editing, onPages } from "./ui.ts";
import { putBack } from "./variants.ts";

const PAPER = "fe-paper";

function lay(): void {
  if (!editing() || !onPages()) return;
  commit();
  putBack();
  const [w, h] = host.deck.size,
    size = el("style", "", `@page{size:${w}px ${h}px;margin:0}`);
  size.id = PAPER;
  document.head.append(size);
  document.body.classList.add(PAPER);
  host
    .list()
    .filter(host.inVersion)
    .forEach(page => page.classList.add(PAPER));
}
function clear(): void {
  document.getElementById(PAPER)?.remove();
  document.querySelectorAll(`.${PAPER}`).forEach(node => node.classList.remove(PAPER));
}
export function mountPrint(): void {
  addEventListener("beforeprint", lay);
  addEventListener("afterprint", clear);
}
