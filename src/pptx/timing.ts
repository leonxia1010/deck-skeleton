import type { Element } from "@xmldom/xmldom";
import { elements, find, remove, walk } from "./oxml.ts";

const EFFECTS = new Set(["clickEffect", "withEffect", "afterEffect"]);

export function timingTargets(root: Element): Element[] {
  const timing = find(root, "p:timing");
  return timing ? [...walk(timing)].filter(node => node.hasAttribute("spid")) : [];
}

export function retarget(
  root: Element,
  moved: ReadonlyMap<number, number>,
  gone: ReadonlySet<number>,
): void {
  const timing = find(root, "p:timing");
  const targets = timingTargets(root);
  if (!timing || !targets.length) return;
  for (const target of targets) {
    const id = Number(target.getAttribute("spid"));
    if (moved.has(id)) target.setAttribute("spid", String(moved.get(id)));
    else if (gone.has(id)) remove(owner(target));
  }
  prune(timing);
  if (!timingTargets(root).length) remove(timing);
}

function owner(target: Element): Element {
  if (target.localName !== "spTgt") return target;
  for (
    let node = target.parentNode as Element | null;
    node;
    node = node.parentNode as Element | null
  ) {
    if (
      node.localName === "par" &&
      EFFECTS.has(find(node, "p:cTn")?.getAttribute("nodeType") ?? "")
    )
      return node;
    if (node.localName === "seq") return node;
  }
  return target;
}

function prune(timing: Element): void {
  for (;;) {
    const empty = [...walk(timing)].filter(node => {
      if (node.localName !== "par" && node.localName !== "seq") return false;
      const list = find(find(node, "p:cTn") ?? node, "p:childTnLst");
      return !!list && !elements(list).length;
    });
    const builds = find(timing, "p:bldLst");
    if (builds && !elements(builds).length) empty.push(builds);
    if (!empty.length) return;
    empty.forEach(remove);
  }
}
