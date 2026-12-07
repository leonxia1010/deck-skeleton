import type { Context } from "../context.ts";
import type { Block } from "../schema.ts";
import type { ShapeTree } from "./index.ts";
import { renderShape } from "./shapes.ts";

export function renderTbox(shapes: ShapeTree, block: Block, ctx: Context): void {
  renderShape(shapes, block, "tbox", ctx);
}
