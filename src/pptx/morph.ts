import type { Element } from "@xmldom/xmldom";
import { elements, find, make, sub, walk } from "./oxml.ts";
import { NS } from "./package.ts";

export const MORPH_MS = 1000;

export type Scene = Readonly<{
  morph: boolean;
  shapes: readonly Element[];
  late: ReadonlySet<Element>;
}>;

export function morphTransition(slide: Element): Element {
  const alternate = make(slide.ownerDocument!, "mc:AlternateContent");
  alternate.setAttributeNS(NS.xmlns, "xmlns:p159", NS.p159);
  const morph = sub(sub(alternate, "mc:Choice", { Requires: "p159" }), "p:transition", {
    spd: "slow",
  });
  morph.setAttributeNS(NS.p14, "p14:dur", String(MORPH_MS));
  sub(morph, "p159:morph", { option: "byObject" });
  sub(sub(sub(alternate, "mc:Fallback"), "p:transition", { spd: "slow" }), "p:fade");
  return alternate;
}

export const morphClasses = (): Record<string, string> => ({
  image: "picture",
  html: "picture",
  line: "line",
  table: "table",
  chart: "chart",
  group: "group",
});

const named = (shape: Element) => elements(elements(shape)[0]!)[0]!;
const DRAWN_AS: Record<string, string> = { pic: "image", cxnSp: "line", grpSp: "group" };

const isChart = (frame: Element) =>
  [...walk(frame)].some(node => node.getAttribute("uri")?.endsWith("/chart"));

function keyOf(shape: Element): string {
  const kind =
      shape.localName === "graphicFrame"
        ? isChart(shape)
          ? "chart"
          : "table"
        : DRAWN_AS[shape.localName!],
    label = named(shape).getAttribute("name")!;
  return [
    morphClasses()[kind ?? ""] ?? "shape",
    label,
    ...(kind === "chart" ? [find(shape, "p:xfrm")!.toString()] : []),
  ].join(" ");
}

export function nameMorphs(scenes: readonly Scene[]): void {
  let before = new Map<string, string[]>(),
    used = new Set<string>();
  const fresh = (label: string) => {
    let name = `!!${label}`;
    for (let turn = 2; used.has(name); turn++) name = `!!${label} (${turn})`;
    used.add(name);
    return name;
  };
  scenes.forEach((scene, index) => {
    if (!scene.morph) [before, used] = [new Map(), new Set()];
    if (!scene.morph && !scenes[index + 1]?.morph) return;
    const now = new Map<string, string[]>();
    for (const shape of scene.shapes) {
      const key = keyOf(shape),
        name =
          (scene.late.has(shape) ? undefined : before.get(key)?.shift()) ??
          fresh(named(shape).getAttribute("name")!);
      named(shape).setAttribute("name", name);
      now.set(key, [...(now.get(key) ?? []), name]);
    }
    before = now;
  });
}
