import { escapeHtml, num, px } from "./paint.ts";

type Deck = {
  langs: string[];
  all: (lang: string) => HTMLElement[];
  inVersion?: (section: HTMLElement) => boolean;
  at?: (node: Element) => { e: string | null; tag: string; text: string };
  renumber?: () => void;
};
type Host = typeof globalThis & { DECK: Deck; forgeBreakLines: (root?: ParentNode) => void };

function forgeShell(): void {
  const host = globalThis as Host;
  const D = host.DECK;
  const stage = document.getElementById("stage")!;
  D.at = node => ({ e: node.getAttribute("data-id"), tag: node.tagName.toLowerCase(), text: node.textContent ?? "" });
  function number(): void {
    const inVersion = D.inVersion;
    if (!inVersion) return;
    D.langs.forEach(lang => {
      let k = 0;
      D.all(lang).forEach(section => {
        const on = inVersion(section);
        if (on) k++;
        section.querySelectorAll('[data-field="page"]').forEach(n => (n.textContent = on ? String(k) : ""));
      });
    });
  }
  function lay(): void {
    stage.classList.add("fz-lay");
    host.forgeBreakLines(stage);
    stage.classList.remove("fz-lay");
    number();
  }
  D.renumber = number;
  document.addEventListener("deck:version", number);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", lay);
  else lay();
  if (document.fonts) document.fonts.ready.then(lay);
}

export const SHELL_SCRIPT = `(${forgeShell.toString()})();`;

export const shellCss = ([width, height]: readonly [number, number]) => [
  `#stage,#guides{width:${num(width)}px;height:${num(height)}px}`,
  `#ov .thumb{height:calc(var(--tw,384px)*${num(height / width)})}`,
  "#stage>.slide{position:absolute;left:0;top:0}",
  "#stage.fz-lay>.slide,#stage.fz-lay [data-for]{display:block!important}",
  "#guides .fz-v{top:0;bottom:0;width:0;border-left:2px solid #e0218a}",
  "#guides .fz-h{left:0;right:0;height:0;border-top:2px solid #e0218a}",
].join("\n");

export function guidesHtml(guides: readonly unknown[] | null): string {
  const lines = (guides ?? []).flatMap(g => {
    if (typeof g !== "object" || g === null) return [];
    const { orient, pos } = g as { orient?: unknown; pos?: unknown };
    if (typeof pos !== "number") return [];
    return orient === "h" ? [`<i class="fz-h" style="top:${escapeHtml(px(pos))}"></i>`] : [`<i class="fz-v" style="left:${escapeHtml(px(pos))}"></i>`];
  });
  return `<div id="guides">${lines.join("")}</div>`;
}
