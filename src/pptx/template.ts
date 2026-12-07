import { readFileSync } from "node:fs";
import { find, findAll, remove } from "./oxml.ts";
import { NS } from "./package.ts";
import { type Layout, Presentation } from "./presentation.ts";
import { ValueError } from "./python.ts";
import { ForgeError } from "./schema.ts";

export const BLANK_LAYOUT_NAMES = ["空白", "Blank"] as const;
export const BLANK_LAYOUT_INDEX = 6;
const SECTIONS_EXT_URI = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}";

export function openTemplate(path: string): Presentation {
  let presentation: Presentation;
  try {
    presentation = Presentation.open(readFileSync(path), path);
  } catch (error) {
    if (error instanceof TypeError || error instanceof ValueError) throw error;
    throw new ForgeError(`cannot open template ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const root = presentation.root;
  for (const entry of findAll(presentation.slideIdList(), "p:sldId")) {
    presentation.pkg.unrelate(presentation.part, entry.getAttributeNS(NS.r, "id") ?? "");
    remove(entry);
  }
  findAll(root, "p:custShowLst").forEach(remove);
  const extensions = find(root, "p:extLst");
  if (extensions) findAll(extensions, "p:ext").filter(ext => ext.getAttribute("uri") === SECTIONS_EXT_URI).forEach(remove);
  presentation.pkg.prune();
  return presentation;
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
