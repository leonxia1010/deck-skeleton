import type { Element } from "@xmldom/xmldom";
import { elements, make, sub } from "./oxml.ts";
import { NS } from "./package.ts";

export const MORPH_MS = 1000;

export type Scene = Readonly<{ morph: boolean; shapes: readonly Element[]; late: ReadonlySet<Element> }>;

export function morphTransition(slide: Element): Element {
  const alternate = make(slide.ownerDocument!, "mc:AlternateContent");
  alternate.setAttributeNS(NS.xmlns, "xmlns:p159", NS.p159);
  const morph = sub(sub(alternate, "mc:Choice", { Requires: "p159" }), "p:transition", { spd: "slow" });
  morph.setAttributeNS(NS.p14, "p14:dur", String(MORPH_MS));
  sub(morph, "p159:morph", { option: "byObject" });
  sub(sub(sub(alternate, "mc:Fallback"), "p:transition", { spd: "slow" }), "p:fade");
  return alternate;
}

export function nameMorphs(scenes: readonly Scene[]): void {
  let before = new Map<string, Element>();
  let used = new Map<string, number>();
  scenes.forEach((scene, index) => {
    if (!scene.morph) [before, used] = [new Map(), new Map()];
    if (!scene.morph && !scenes[index + 1]?.morph) return;
    const now = new Map<string, Element>();
    for (const shape of scene.shapes) {
      const named = elements(elements(shape)[0]!)[0]!, label = named.getAttribute("name")!;
      const met = scene.late.has(shape) ? undefined : before.get(label);
      if (met?.localName === shape.localName) named.setAttribute("name", elements(elements(met)[0]!)[0]!.getAttribute("name")!);
      else {
        const turn = (used.get(label) ?? 0) + 1;
        used.set(label, turn);
        named.setAttribute("name", turn === 1 ? `!!${label}` : `!!${label} (${turn})`);
      }
      now.set(label, shape);
    }
    before = now;
  });
}
