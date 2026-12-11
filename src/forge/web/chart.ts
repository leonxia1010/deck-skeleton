import { type Context, resolveBbox, warn } from "../../pptx/context.ts";
import type { Block } from "../../pptx/schema.ts";
import { type Part, placeholder, type Web } from "./blocks.ts";

export function renderChart(block: Block, ctx: Context, _web: Web): Part | null {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, "chart has no usable bbox; skipped");
    return null;
  }
  warn(ctx, "charts are drawn as a placeholder on the web page");
  return placeholder(bbox, "chart");
}
