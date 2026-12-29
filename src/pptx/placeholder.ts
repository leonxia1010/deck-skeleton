import type { Element } from "@xmldom/xmldom";
import { elements, find, type Tag, walk } from "./oxml.ts";
import type { PartName } from "./package.ts";
import type { Presentation } from "./presentation.ts";

export type Heritage = Readonly<{ kind: string; shape: Element; style: Element | undefined }>;

const KINDS: Readonly<Record<string, string>> = {
  title: "title",
  ctrTitle: "title",
  dt: "dt",
  ftr: "ftr",
  sldNum: "sldNum",
};
const STYLES: Readonly<Record<string, Tag>> = { title: "p:titleStyle", body: "p:bodyStyle" };
const LAYERED = /^(spPr|ln|txBody|bodyPr|lstStyle|lvl\dpPr|defRPr)$/;
const KEPT = new Set(["nvSpPr", "nvPicPr", "p", "extLst"]);
const ONE_OF: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    ["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"].map(name => [
      name,
      "fill",
    ]),
  ),
  ...Object.fromEntries(["prstGeom", "custGeom"].map(name => [name, "geometry"])),
  ...Object.fromEntries(["noAutofit", "normAutofit", "spAutoFit"].map(name => [name, "fit"])),
  ...Object.fromEntries(["buNone", "buChar", "buAutoNum", "buBlip"].map(name => [name, "bullet"])),
  ...Object.fromEntries(["buClr", "buClrTx"].map(name => [name, "bullet color"])),
  ...Object.fromEntries(["buSzPts", "buSzPct", "buSzTx"].map(name => [name, "bullet size"])),
  ...Object.fromEntries(["buFont", "buFontTx"].map(name => [name, "bullet font"])),
};

export const slotOf = (node: Element) => ONE_OF[node.localName ?? ""] ?? node.localName;
const holderOf = (shape: Element) => {
  const visual = elements(shape)[0] && find(elements(shape)[0]!, "p:nvPr");
  return visual && find(visual, "p:ph");
};
const kindOf = (holder: Element) => KINDS[holder.getAttribute("type") ?? ""] ?? "body";
const same = (name: string, a: Element, b: Element) =>
  (a.getAttribute(name) || "") === (b.getAttribute(name) || "");

function holders(
  presentation: Presentation,
  part: PartName,
): (readonly [shape: Element, holder: Element])[] {
  const tree = find(find(presentation.pkg.xml(part).documentElement!, "p:cSld")!, "p:spTree")!;
  return elements(tree).flatMap(shape => {
    const holder = elements(shape).length ? holderOf(shape) : undefined;
    return holder ? [[shape, holder] as const] : [];
  });
}

export function heritage(
  presentation: Presentation,
  layout: PartName,
  master: PartName,
  shape: Element,
): Heritage {
  const own = holderOf(shape)!,
    kind = kindOf(own);
  const alike = holders(presentation, layout).filter(([, holder]) => kindOf(holder) === kind);
  const parent =
    alike.find(([, holder]) => same("idx", holder, own)) ??
    alike.find(([, holder]) => same("type", holder, own)) ??
    alike[0];
  const base = holders(presentation, master).find(([, holder]) => kindOf(holder) === kind);
  const styles = find(presentation.pkg.xml(master).documentElement!, "p:txStyles");
  const settled = [parent, base].reduce(
    (out, source) => (source ? inherit(out, source[0]) : out),
    plain(shape),
  );
  return { kind, shape: settled, style: styles && find(styles, STYLES[kind] ?? "p:otherStyle") };
}

function plain(shape: Element): Element {
  const out = shape.cloneNode(true) as Element;
  const [info] = elements(out);
  const visual = find(info!, "p:nvPr")!;
  visual.removeChild(find(visual, "p:ph")!);
  find(info!, "p:cNvSpPr")?.setAttribute("txBox", "1");
  return out;
}

function inherit(own: Element, base: Element): Element {
  for (const { name, value } of Array.from(base.attributes))
    if (!name.startsWith("xmlns") && !own.hasAttribute(name)) own.setAttribute(name, value);
  for (const node of elements(base)) {
    if (KEPT.has(node.localName ?? "")) continue;
    const mine = elements(own).find(item => slotOf(item) === slotOf(node));
    if (!mine) own.appendChild(own.ownerDocument!.importNode(node, true));
    else if (LAYERED.test(node.localName ?? "") && mine.localName === node.localName)
      inherit(mine, node);
  }
  return own;
}

export function textIn(shape: Element): string {
  const body = find(shape, "p:txBody");
  if (!body) return "";
  return [...walk(body)]
    .map(node =>
      node.localName === "t"
        ? (node.textContent ?? "")
        : node.localName === "br" || node.localName === "p"
          ? " "
          : "",
    )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}
