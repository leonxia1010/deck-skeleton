import type { Element } from "@xmldom/xmldom";
import { elements, find } from "./oxml.ts";

const SHAPES = new Set([
  "sp",
  "grpSp",
  "graphicFrame",
  "cxnSp",
  "pic",
  "contentPart",
  "AlternateContent",
]);

export function shapeTree(root: Element): Element {
  return find(find(root, "p:cSld")!, "p:spTree")!;
}

export function findShapeTree(root: Element): Element | undefined {
  const data = find(root, "p:cSld");
  return data && find(data, "p:spTree");
}

export function shapesIn(parent: Element): Element[] {
  return elements(parent).filter(shape => SHAPES.has(shape.localName ?? ""));
}

export function core(shape: Element): Element {
  if (shape.localName !== "AlternateContent") return shape;
  const choice = elements(shape)[0];
  return (choice && elements(choice)[0]) ?? shape;
}

export function holderOf(plain: Element): Element | undefined {
  const info = elements(plain)[0];
  const visual = info && find(info, "p:nvPr");
  return visual && find(visual, "p:ph");
}

export function nonVisual(
  shape: Element,
): Readonly<{ id: number; name: string; placeholder: boolean; hidden: boolean }> {
  const plain = core(shape);
  const info = elements(plain)[0];
  const properties = info && find(info, "p:cNvPr");
  return {
    id: Number(properties?.getAttribute("id")),
    name: properties?.getAttribute("name") ?? "",
    placeholder: !!holderOf(plain),
    hidden: ["1", "true"].includes(properties?.getAttribute("hidden") ?? ""),
  };
}

export function shapeId(shape: Element): number {
  return nonVisual(shape).id;
}

export function topShapes(root: Element): Element[] {
  const tree = findShapeTree(root);
  return tree ? shapesIn(tree).filter(shape => !nonVisual(shape).placeholder) : [];
}

export function hiddenShapes(root: Element): Element[] {
  const within = (parent: Element): Element[] =>
    shapesIn(parent).flatMap(shape => {
      if (nonVisual(shape).hidden) return [shape];
      return shape.localName === "AlternateContent"
        ? elements(shape).flatMap(within)
        : within(shape);
    });
  const tree = findShapeTree(root);
  return tree ? within(tree) : [];
}
