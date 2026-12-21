import type { Element } from "@xmldom/xmldom";
import { type Context, warn } from "../context.ts";
import { insertBefore, iter } from "../oxml.ts";
import type { Block } from "../schema.ts";
import type { ShapeTree } from "./index.ts";

export type Kept = ReadonlyMap<number, Element>;

export function renderKeep(shapes: ShapeTree, block: Block, ctx: Context): void {
  const keep = block.keep;
  const original = typeof keep === "number" ? shapes.kept?.get(keep) : undefined;
  if (!original) {
    warn(ctx, shapes.kept ? `原件 ${JSON.stringify(keep)} 在模板里找不到了，没放进 PPTX` : "原件只能放在母版和版式里，没放进 PPTX");
    return;
  }
  const copy = original.cloneNode(true) as Element;
  const used = new Set([...iter(shapes.tree.ownerDocument!.documentElement!, ["p:cNvPr"])].map(node => Number(node.getAttribute("id"))));
  for (const properties of iter(copy, ["p:cNvPr"])) {
    const id = Number(properties.getAttribute("id"));
    const fresh = used.has(id) ? Math.max(0, ...used) + 1 : id;
    properties.setAttribute("id", String(fresh));
    used.add(fresh);
  }
  insertBefore(shapes.tree, copy, ["p:extLst"]);
}
