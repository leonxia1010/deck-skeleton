import type { Element } from "@xmldom/xmldom";
import { type Context, child, warn } from "../context.ts";
import { elements, remove } from "../oxml.ts";
import type { PartName } from "../package.ts";
import type { Presentation } from "../presentation.ts";
import { KeyError, OSError, PythonTypeError, repr, str, truthy, ValueError } from "../../python.ts";
import { type Block, blockType, SOURCE_KEY } from "../schema.ts";
import { renderChart } from "./chart.ts";
import { renderGroup } from "./group.ts";
import { renderImage } from "./image.ts";
import { type Kept, renderKeep } from "./keep.ts";
import { renderLine, renderLines, renderPath } from "./line.ts";
import { renderShape } from "./shapes.ts";
import { renderTable } from "./table.ts";

export type ShapeTree = Readonly<{
  presentation: Presentation;
  part: PartName;
  tree: Element;
  kept?: Kept;
}>;
export type Renderer = (shapes: ShapeTree, block: Block, ctx: Context) => void;

const AUTO_SHAPES = [
  "rect",
  "circle",
  "ellipse",
  "trapezoid",
  "chevron",
  "home_plate",
  "arrow",
  "arc",
  "barc",
  "pie",
  "preset",
] as const;

export const RENDERERS: Readonly<Record<string, Renderer>> = {
  tbox: (shapes: ShapeTree, block: Block, ctx: Context) => renderShape(shapes, block, "tbox", ctx),
  table: renderTable,
  image: renderImage,
  chart: renderChart,
  line: renderLine,
  lines: renderLines,
  path: renderPath,
  group: renderGroup,
  keep: renderKeep,
  ...Object.fromEntries(
    AUTO_SHAPES.map(kind => [
      kind,
      (shapes: ShapeTree, block: Block, ctx: Context) => renderShape(shapes, block, kind, ctx),
    ]),
  ),
};

export function renderBlocks(
  shapes: ShapeTree,
  blocks: readonly Block[],
  ctx: Context,
): Element[][] {
  return blocks.map((block, index) => {
    const source = block[SOURCE_KEY];
    const before = elements(shapes.tree).length;
    renderBlock(
      shapes,
      block,
      ctx,
      source !== undefined && truthy(source) ? str(source) : `${ctx.path}/${index}`,
    );
    return elements(shapes.tree).slice(before);
  });
}

export function renderBlock(shapes: ShapeTree, block: Block, ctx: Context, path: string): void {
  const kind = blockType(block);
  const renderer = Object.hasOwn(RENDERERS, kind ?? "") ? RENDERERS[kind!] : undefined;
  const here = child(ctx, {}, path);
  if (!renderer) {
    const keys = Object.keys(block)
      .filter(key => key !== SOURCE_KEY)
      .sort();
    const reason = kind
      ? `block type ${repr(kind)} is not supported yet`
      : `no known block type among ${repr(keys)}`;
    warn(here, `${reason}; skipped`);
    return;
  }
  const before = elements(shapes.tree).length;
  try {
    renderer(shapes, block, child(ctx, block, path));
  } catch (error) {
    if (
      !(
        error instanceof ValueError ||
        error instanceof PythonTypeError ||
        error instanceof KeyError ||
        error instanceof OSError
      )
    )
      throw error;
    elements(shapes.tree).slice(before).forEach(remove);
    warn(here, `${kind} could not be rendered (${error.name}: ${error.message}); skipped`);
  }
}
