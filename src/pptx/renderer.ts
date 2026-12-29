import type { Element } from "@xmldom/xmldom";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { animate, readStep } from "./animation.ts";
import { renderBlocks } from "./blocks/index.ts";
import { type Context, child, type RenderEnv, rootContext, warn } from "./context.ts";
import { writeGuides } from "./guides.ts";
import { writeSections } from "./sections.ts";
import { expandBlocks } from "./macros.ts";
import { morphTransition, nameMorphs, type Scene } from "./morph.ts";
import { addNext, EMU_PER_PT, emu, find, findAll, iter, make, sub } from "./oxml.ts";
import { REL } from "./package.ts";
import { loadDocument } from "./parser.ts";
import { background, drawLayers, dropHidden, on } from "./masters.ts";
import {
  DEFAULT_FILES,
  DEFAULT_TEMPLATE,
  type Layout,
  Presentation,
  type Slide,
} from "./presentation.ts";
import { osError } from "../oserror.ts";
import { formatG, OSError, PythonTypeError, repr, str, truthy } from "../python.ts";
import { checkBounds } from "./qc.ts";
import { WASM } from "./raster.ts";
import {
  type Document,
  dumpDocument,
  dumpPanel,
  ForgeError,
  type Json,
  type JsonObject,
  type Panel,
  type Theme,
} from "./schema.ts";
import { dropUnused, dropUnusedStyles, keepShell } from "./shell.ts";
import { blankLayout, findLayout, openTemplate } from "./template.ts";
import { markLanguage } from "./text.ts";
import { readTheme, type SchemeRgb, ThemeError, writeEastAsian, writeTheme } from "./theme.ts";

export const MERGED_NAME = "merged.forge";
export const THEME_LATIN_FONT = "Arial";
const THEME_SCRIPT_FONTS: Readonly<Record<string, string>> = {
  Jpan: "游ゴシック",
  Hans: "微软雅黑",
  Hant: "微軟正黑體",
};
const TRANSITIONS = new Set([
  "blinds",
  "checker",
  "circle",
  "comb",
  "cover",
  "cut",
  "diamond",
  "dissolve",
  "fade",
  "morph",
  "newsflash",
  "plus",
  "pull",
  "push",
  "random",
  "randomBar",
  "split",
  "strips",
  "wedge",
  "wheel",
  "wipe",
  "zoom",
]);
const WRITE_PROBLEMS: Readonly<Record<string, string>> = {
  EISDIR: "这是一个文件夹",
  EACCES: "没有写权限",
  EPERM: "没有写权限",
  EROFS: "那里只能读不能写",
  ENOTDIR: "上级路径里有一段是文件",
  EEXIST: "上级路径里有一段是文件",
  ENOSPC: "磁盘满了",
};

export type RenderResult = Readonly<{
  output: string;
  slideCount: number;
  warnings: readonly string[];
}>;

export function renderFiles(
  inputs: readonly string[],
  output: string,
  assetDirs: readonly string[] = [],
): RenderResult {
  const { document, raw } = loadDocument(inputs);
  const baseDir = dirname(realpathSync(inputs[0]!));
  const mergedPath = join(baseDir, MERGED_NAME);
  const notes =
    inputs.length > 1 && !inputs.some(path => realpathSync(path) === mergedPath)
      ? keepMerged(mergedPath, raw)
      : [];
  const result = renderDocument(document, output, baseDir, assetDirs);
  return { ...result, warnings: [...notes, ...result.warnings] };
}

function keepMerged(path: string, raw: JsonObject): string[] {
  try {
    writeFileSync(path, JSON.stringify(raw));
    return [];
  } catch (error) {
    const translated = osError(error, path);
    if (!(translated instanceof OSError)) throw error;
    return [`the merged input was not kept: ${translated.message}`];
  }
}

export function renderDocument(
  given: Document,
  output: string,
  baseDir: string,
  assetDirs: readonly string[] = [],
  deckRoot: string | null = null,
): RenderResult {
  const missing = [WASM, ...DEFAULT_FILES].find(path => !existsSync(path));
  if (missing) throw new ForgeError(`${missing} 不在，重装技能`);
  const warnings: string[] = [];
  let document = given;
  let presentation: Presentation;
  if (document.template) {
    const template = openTemplate(templatePath(document.template, baseDir));
    presentation = template.presentation;
    warnings.push(...template.dropped);
    const [width, height] = presentation.slideSize().map(size => size / EMU_PER_PT) as [
      number,
      number,
    ];
    for (const [key, size] of [
      ["width", width],
      ["height", height],
    ] as const) {
      if (document.given[key] && Math.abs(document[key] - size) > 0.01) {
        warnings.push(
          `${key} ${formatG(document[key])} differs from the template's ${formatG(size)}; the template's is used`,
        );
      }
    }
    document = { ...document, width, height };
  } else {
    presentation = Presentation.open(readFileSync(DEFAULT_TEMPLATE), DEFAULT_TEMPLATE);
    keepShell(presentation);
    presentation.setSlideSize(emu(document.width), emu(document.height));
    prepareTemplate(presentation);
  }
  const env: RenderEnv = {
    baseDir,
    assetDirs,
    deckRoot,
    slideWidth: document.width,
    slideHeight: document.height,
    warnings,
    placed: [],
    scheme: scheme(presentation, document.theme),
  };
  const root = child(rootContext(env), dumpDocument(document));
  const layered = document.master !== null || Object.keys(document.layouts).length > 0;
  if (layered && document.theme)
    writeEastAsian(presentation.pkg, presentation.part, document.theme);
  const layoutOf = layered
    ? drawLayers(presentation, document, root)
    : templateLayouts(presentation, warnings);
  dropHidden(presentation);

  let pageNumber = document.page_start;
  const scenes: Scene[] = [];
  document.panels.forEach((panel, index) => {
    if (panel.page_start !== null) pageNumber = panel.page_start;
    const slide = presentation.addSlide(layoutOf(panel, index));
    if (layered && !panel.master) slide.root.setAttribute("showMasterSp", "0");
    const scene = renderPanel(presentation, slide, panel, {
      ...on(root, document.layouts[panel.layout ?? ""]),
      slideNumber: index + 1,
      pageNumber,
    });
    if (!panel.hidden) scenes.push(scene);
    pageNumber += 1;
  });
  nameMorphs(scenes);

  if (document.lang) {
    for (const slide of presentation.slides) {
      markLanguage(slide.root, document.lang);
      const notes = presentation.notes(slide);
      if (notes) markLanguage(notes, document.lang);
    }
  }
  if (document.guides !== null) writeGuides(presentation, document.guides);
  if (document.sections.length) writeSections(presentation, document.sections);
  warnings.push(...checkBounds(env.placed, document.width, document.height));

  const titles = document.panels.flatMap(panel => (panel.title ? [panel.title] : []));
  const extraTitle = document.extra.title;
  presentation.setTitle(
    str(extraTitle !== undefined && truthy(extraTitle) ? extraTitle : (titles[0] ?? "")),
  );
  dropUnusedStyles(presentation);
  dropUnused(presentation);
  write(output, presentation.save());
  return { output, slideCount: document.panels.length, warnings };
}

function templateLayouts(
  presentation: Presentation,
  warnings: string[],
): (panel: Panel, index: number) => Layout {
  const blank = blankLayout(presentation);
  return (panel, index) => {
    const layout = panel.layout ? findLayout(presentation, panel.layout) : blank;
    if (layout) return layout;
    warnings.push(
      `[slide ${index + 1}] layout ${repr(panel.layout)} not found; used the blank layout`,
    );
    return blank;
  };
}

export function scheme(presentation: Presentation, theme: Theme | null): SchemeRgb {
  try {
    if (theme) writeTheme(presentation.pkg, presentation.part, theme);
    return readTheme(presentation.pkg, presentation.part).colors;
  } catch (error) {
    if (!(error instanceof ThemeError)) throw error;
    if (theme) throw new ForgeError(`cannot write the theme: ${error.message}`);
    return {};
  }
}

function write(output: string, bytes: Uint8Array): void {
  try {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, bytes);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === undefined) throw error;
    throw new ForgeError(`写不了 ${output}：${WRITE_PROBLEMS[code] ?? code}，换一个输出路径`);
  }
}

export function templatePath(value: string, baseDir: string): string {
  const path = value.replace(/^~(?=\/|$)/, homedir());
  return isAbsolute(path) ? path : join(baseDir, path);
}

export function prepareTemplate(presentation: Presentation): void {
  find(presentation.root, "p:sldSz")!.removeAttribute("type");
  const themePart = presentation.pkg.related(presentation.part, REL.theme)[0]!;
  const theme = presentation.pkg.xml(themePart).documentElement!;
  for (const fonts of iter(theme, ["a:majorFont", "a:minorFont"])) {
    find(fonts, "a:latin")!.setAttribute("typeface", THEME_LATIN_FONT);
    for (const font of findAll(fonts, "a:font")) {
      const replacement = THEME_SCRIPT_FONTS[font.getAttribute("script") ?? ""];
      if (replacement) font.setAttribute("typeface", replacement);
    }
  }
}

function renderPanel(presentation: Presentation, slide: Slide, panel: Panel, base: Context): Scene {
  const link = (url: string) => presentation.pkg.relate(slide.part, REL.hyperlink, url, true);
  const ctx = child({ ...base, link }, dumpPanel(panel));
  const macroWarning = (path: string, message: string) =>
    ctx.env.warnings.push(`[slide ${ctx.slideNumber}] ${path}: ${message}`);
  background(presentation, slide.part, slide.root, panel, ctx);
  const tree = find(find(slide.root, "p:cSld")!, "p:spTree")!;
  const blocks = expandBlocks(panel.blocks, macroWarning);
  const drawn = renderBlocks({ presentation, part: slide.part, tree }, blocks, ctx);
  if (panel.memo) presentation.setNotes(slide, panel.memo);
  if (panel.hidden) slide.root.setAttribute("show", "0");
  transition(slide, panel.transition, ctx);
  animate(slide.root, blocks, drawn, (index, message) =>
    warn(child(ctx, {}, `${ctx.path}/${index}`), message),
  );
  if (truthy(panel.page_number))
    warn(ctx, "panel page_number is not supported yet; use a run with `field: page` instead");
  const late = new Set(
    blocks.flatMap((block, index) => (readStep(block.step) === null ? [] : drawn[index]!)),
  );
  return { morph: panel.transition?.effect === "morph", shapes: drawn.flat(), late };
}

function transition(slide: Slide, value: JsonObject | null, ctx: Context): void {
  const effect: Json | undefined = value?.effect;
  if (effect === undefined || !truthy(effect) || effect === "none") return;
  if (typeof effect === "object")
    throw new PythonTypeError(`unhashable type: '${Array.isArray(effect) ? "list" : "dict"}'`);
  if (typeof effect !== "string" || !TRANSITIONS.has(effect)) {
    warn(ctx, `transition effect ${repr(effect)} is not supported; skipped`);
    return;
  }
  addNext(
    find(slide.root, "p:clrMapOvr") ?? find(slide.root, "p:cSld")!,
    effect === "morph" ? morphTransition(slide.root) : plainTransition(slide.root, effect),
  );
}

function plainTransition(slide: Element, effect: string): Element {
  const node = make(slide.ownerDocument!, "p:transition", { spd: "fast" });
  sub(node, `p:${effect}`);
  return node;
}
