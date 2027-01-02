import { readFileSync } from "node:fs";
import type { Convert } from "./image-file.ts";
import { findAll, remove } from "./oxml.ts";
import { REL } from "./package.ts";
import { type Layout, Presentation } from "./presentation.ts";
import { ForgeError } from "./schema.ts";
import { keepShell } from "./shell.ts";

export type Template = Readonly<{
  presentation: Presentation;
  mainType: string;
  macros: boolean;
  dropped: readonly string[];
}>;

export const BLANK_LAYOUT_NAMES = ["空白", "Blank"] as const;
export const BLANK_LAYOUT_INDEX = 6;

export function openTemplate(path: string, convert?: Convert): Template {
  let presentation: Presentation;
  try {
    presentation = Presentation.open(readFileSync(path), path, convert);
  } catch (error) {
    throw new ForgeError(
      `cannot open template ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  findAll(presentation.slideIdList(), "p:sldId").forEach(remove);
  const mainType = presentation.pkg.contentType(presentation.part);
  const macros = presentation.pkg.related(presentation.part, REL.vbaProject).length > 0;
  return { presentation, mainType, macros, dropped: keepShell(presentation) };
}

export function slimTemplate(path: string): Uint8Array {
  const {
    presentation: { pkg, part },
    mainType,
  } = openTemplate(path);
  pkg.retype(part, mainType);
  return pkg.save(rels => rels);
}

export function findLayout(presentation: Presentation, name: string): Layout | undefined {
  return presentation.layouts().find(layout => layout.name === name);
}

export function blankLayout(presentation: Presentation): Layout {
  for (const name of BLANK_LAYOUT_NAMES) {
    const layout = findLayout(presentation, name);
    if (layout) return layout;
  }
  const every = presentation.layouts();
  const layout = every[Math.min(BLANK_LAYOUT_INDEX, every.length - 1)];
  if (!layout) throw new RangeError("list index out of range");
  return layout;
}
