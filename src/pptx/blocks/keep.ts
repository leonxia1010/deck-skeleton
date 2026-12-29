import type { Element } from "@xmldom/xmldom";
import { type Context, warn } from "../context.ts";
import { insertBefore, iter } from "../oxml.ts";
import type { Block } from "../schema.ts";
import type { ShapeTree } from "./index.ts";

export type Kept = Map<number, Element[]>;

function take(kept: Kept | undefined, block: Block): Element | undefined {
  const candidates = typeof block.keep === "number" ? kept?.get(block.keep) : undefined;
  if (!candidates?.length) return undefined;
  const named = candidates.findIndex(
    shape => [...iter(shape, ["p:cNvPr"])][0]?.getAttribute("name") === block.name,
  );
  return candidates.splice(Math.max(named, 0), 1)[0];
}

export function renderKeep(shapes: ShapeTree, block: Block, ctx: Context): void {
  const keep = block.keep;
  const original = take(shapes.kept, block);
  if (!original) {
    warn(
      ctx,
      shapes.kept
        ? `原件 ${JSON.stringify(keep)} 在模板里找不到了，没放进 PPTX`
        : "原件只能放在母版和版式里，没放进 PPTX",
    );
    return;
  }
  const copy = original.cloneNode(true) as Element;
  const used = new Set(
    [...iter(shapes.tree.ownerDocument!.documentElement!, ["p:cNvPr"])].map(node =>
      Number(node.getAttribute("id")),
    ),
  );
  for (const properties of iter(copy, ["p:cNvPr"])) {
    const id = Number(properties.getAttribute("id"));
    const fresh = used.has(id) ? Math.max(0, ...used) + 1 : id;
    properties.setAttribute("id", String(fresh));
    used.add(fresh);
  }
  insertBefore(shapes.tree, copy, ["p:extLst"]);
}
