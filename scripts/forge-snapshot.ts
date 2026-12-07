import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { isGradient, type Paint, parsePaint } from "../src/pptx/color.ts";
import { type Context, child, margin, paint, resolveBbox, rootContext } from "../src/pptx/context.ts";
import { expandBlocks } from "../src/pptx/macros.ts";
import { loadDocument } from "../src/pptx/parser.ts";
import { str, truthy, ValueError } from "../src/pptx/python.ts";
import { blockType, dumpDocument, dumpPanel, type Json, SOURCE_KEY } from "../src/pptx/schema.ts";
import type { Style } from "../src/pptx/style.ts";

type Out = null | boolean | number | string | Out[] | { [key: string]: Out };

function canon(value: Json | undefined): Out {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : { $float: Number.isNaN(value) ? "nan" : value > 0 ? "inf" : "-inf" };
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canon);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, canon(item)]));
}

function paintOut(value: Paint | null): Out {
  if (value === null) return null;
  const color = (c: { rgb: string; alpha: number }) => ({ type: "Color", rgb: c.rgb, alpha: canon(c.alpha) });
  if (!isGradient(value)) return color(value);
  return { type: "Gradient", stops: value.stops.map(color), kind: value.kind, angle: canon(value.angle), center: value.center.map(canon) };
}

function styleOut(style: Style): Out {
  return {
    font: canon(style.font),
    ea_font: canon(style.eaFont),
    cs_font: canon(style.csFont),
    size_pt: canon(style.sizePt),
    color: style.color === undefined ? null : paintOut(style.color),
    bold: canon(style.bold),
    italic: canon(style.italic),
    underline: canon(style.underline),
    strike: canon(style.strike),
  };
}

function failed(error: Error): { error: string } {
  return { error: `${error.name}: ${error.message}` };
}

function attempt(fn: () => Out): Out {
  try {
    return fn();
  } catch (error) {
    if (error instanceof ValueError || error instanceof TypeError) return failed(error);
    throw error;
  }
}

function contextOut(ctx: Context): Out {
  return { style: styleOut(ctx.style), props: canon(ctx.props as Json), offset: ctx.offset.map(canon), path: ctx.path };
}

function walk(blocks: readonly Json[], ctx: Context): Out[] {
  return blocks.map((raw, index) => {
    const block = raw as { readonly [key: string]: Json };
    const source = block[SOURCE_KEY];
    const path = source !== undefined && truthy(source) ? str(source) : `${ctx.path}/${index}`;
    const kind = blockType(block);
    const shown = Object.fromEntries(Object.entries(block).filter(([key, value]) => !(key === "group" && Array.isArray(value))));
    const entry: { [key: string]: Out } = { path, kind, block: canon(shown) };
    let here: Context;
    try {
      here = child(ctx, block, path);
    } catch (error) {
      if (error instanceof ValueError) return { ...entry, ...failed(error) };
      throw error;
    }
    entry.ctx = contextOut(here);
    entry.fill = attempt(() => paintOut(paint(here, "fill")));
    entry.stroke = attempt(() => paintOut(paint(here, "stroke")));
    entry.margin = attempt(() => canon(margin(here)));
    const bbox = resolveBbox(block);
    entry.bbox = canon(bbox);
    const group = block.group;
    if (kind === "group" && Array.isArray(group)) {
      const box = truthy(block.local_coord) ? bbox : null;
      const offset: readonly [number, number] = box ? [here.offset[0] + box[0], here.offset[1] + box[1]] : here.offset;
      entry.children = walk(group, { ...here, path: `${here.path}/group`, offset });
    }
    return entry;
  });
}

export function snapshot(paths: readonly string[]): Out {
  try {
    const { document, raw } = loadDocument(paths);
    const env = { baseDir: dirname(paths[0]!), assetDirs: [], slideWidth: document.width, slideHeight: document.height, warnings: [], placed: [] };
    const root = child(rootContext(env), dumpDocument(document));
    let page = document.page_start;
    const panels = document.panels.map((panel, index) => {
      if (panel.page_start !== null) page = panel.page_start;
      const ctx = child({ ...root, slideNumber: index + 1, pageNumber: page }, dumpPanel(panel));
      const warnings: string[] = [];
      const blocks = expandBlocks(panel.blocks, (path, message) => warnings.push(`[slide ${ctx.slideNumber}] ${path}: ${message}`));
      const bgColor = panel.bg_color;
      const out = {
        panel: canon(dumpPanel(panel)),
        page,
        ctx: contextOut(ctx),
        bg: bgColor ? attempt(() => paintOut(parsePaint(bgColor))) : null,
        warnings,
        blocks: walk(blocks, ctx),
      };
      page += 1;
      return out;
    });
    const given = (["height", "width"] as const).filter(key => document.given[key]);
    return { ok: true, document: canon(dumpDocument(document)), given, root: contextOut(root), raw: canon(raw), panels };
  } catch (error) {
    return { ok: false, ...failed(error instanceof Error ? error : new Error(String(error))) };
  }
}

if (import.meta.main) {
  const cases = JSON.parse(readFileSync(0, "utf8")) as string[][];
  process.stdout.write(JSON.stringify(cases.map(snapshot)));
}
