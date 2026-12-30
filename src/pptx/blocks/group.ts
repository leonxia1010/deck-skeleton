import { type Context, resolveBbox, warn } from "../context.ts";
import { emu, find } from "../oxml.ts";
import { addGroupShape, setGroupFrame, setShapeName } from "../presentation.ts";
import { PythonTypeError, truthy, typeName } from "../../python.ts";
import type { Block, Json } from "../schema.ts";
import { renderBlocks, type ShapeTree } from "./index.ts";
import { applyTransform } from "./shapes.ts";

function children(value: Json): readonly Block[] {
  if (!Array.isArray(value))
    throw new PythonTypeError(`'${typeName(value)}' object is not iterable`);
  return value as readonly Block[];
}

export function renderGroup(shapes: ShapeTree, block: Block, ctx: Context): void {
  const members = block.group!;
  const childCtx = { ...ctx, path: `${ctx.path}/group` };
  if (!truthy(block.local_coord ?? null)) {
    renderBlocks(shapes, children(members), childCtx);
    return;
  }
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, "a local_coord group needs a bbox; its children were placed as if it had none");
    renderBlocks(shapes, children(members), childCtx);
    return;
  }
  const group = addGroupShape(shapes.tree);
  const origin = [ctx.offset[0] + bbox[0], ctx.offset[1] + bbox[1]] as const;
  renderBlocks({ ...shapes, tree: group }, children(members), {
    ...childCtx,
    offset: origin,
    grouped: true,
  });
  setGroupFrame(group, [emu(bbox[0]), emu(bbox[1]), emu(bbox[2]), emu(bbox[3])]);
  applyTransform(find(group, "p:grpSpPr")!, block);
  const id = block.id;
  if (typeof id === "string" && id) setShapeName(group, id);
}
