import { readFileSync } from "node:fs";
import { leadsOut, resolve } from "../../pptx/blocks/image.ts";
import { ColorError, parsePaint } from "../../pptx/color.ts";
import { child, type Context, type RenderEnv, rootContext, warn } from "../../pptx/context.ts";
import { expandBlocks } from "../../pptx/macros.ts";
import { DEFAULT_TEMPLATE, Presentation } from "../../pptx/presentation.ts";
import { prepareTemplate, scheme } from "../../pptx/renderer.ts";
import {
  type Block,
  type Document,
  dumpDocument,
  dumpPanel,
  ForgeError,
  type JsonObject,
  type Layer,
} from "../../pptx/schema.ts";
import { readTheme, SCHEME_COLORS, seenThrough } from "../../pptx/theme.ts";
import { truthy } from "../../python.ts";
import { TRANSITIONS } from "../motion.ts";
import { dataUri, renderBlocks, warnTiff, type Web } from "./blocks.ts";
import { LINEBREAK_SCRIPT } from "./linebreak.ts";
import { escapeHtml, paintCss, px, SCALE } from "./paint.ts";
import type { Look } from "./text.ts";

export type WebOptions = Readonly<{
  baseDir: string;
  assetDirs?: readonly string[];
  pages?: readonly string[];
  lang?: string;
  assetUrl?: (path: string) => string;
  marks?: boolean;
  prefix?: string;
  spare?: Readonly<Record<string, string>>;
}>;
export type WebPanel = Readonly<{ html: string; warnings: readonly string[] }>;
export type WebDeck = Readonly<{
  sections: readonly string[];
  css: string;
  script: string;
  warnings: readonly string[];
}>;

const DEFAULT_EAST_ASIAN = "Microsoft YaHei";

function deckLook(document: Document): Look {
  const presentation = Presentation.open(readFileSync(DEFAULT_TEMPLATE), DEFAULT_TEMPLATE);
  prepareTemplate(presentation);
  const colors = scheme(presentation, document.theme);
  const minor = readTheme(presentation.pkg, presentation.part).fonts.minor ?? {};
  return { scheme: colors, latin: minor.latin || "Arial", ea: minor.ea || DEFAULT_EAST_ASIAN };
}

const variables = ({ scheme }: Look, names: readonly string[]): string[] =>
  SCHEME_COLORS.filter(name => names.includes(name)).map(
    name => `--${name}:#${scheme[name] ?? "000000"}`,
  );

function css(document: Document, look: Look): string {
  return [
    `.slide{position:relative;width:${px(document.width)};height:${px(document.height)};overflow:hidden;background:var(--bg1);font-kerning:none;text-spacing-trim:space-all;-webkit-font-smoothing:antialiased;${variables(look, SCHEME_COLORS).join(";")}}`,
    ".slide *{box-sizing:border-box;margin:0;padding:0}",
    ".slide .b{position:absolute}",
    ".slide svg.g{position:absolute;left:0;top:0;overflow:visible}",
    ".slide .tb{position:absolute;display:flex;flex-direction:column;overflow:visible;white-space:pre-wrap;word-break:normal;overflow-wrap:break-word;line-break:auto}",
    ".slide table.t{position:absolute;left:0;top:0;border-collapse:collapse;table-layout:fixed}",
    ".slide td{overflow:visible;white-space:pre-wrap;word-break:normal;overflow-wrap:break-word}",
    ".slide .cell{display:flex;flex-direction:column}",
  ].join("\n");
}

function pageNumbers(document: Document): number[] {
  let page = document.page_start;
  return document.panels.map(panel => {
    if (panel.page_start !== null) page = panel.page_start;
    return page++;
  });
}

function background(value: string | null, ctx: Context): string {
  if (!value) return "";
  try {
    const paint = parsePaint(value);
    return paint === null ? "" : `background:${paintCss(paint, ctx.env.scheme)}`;
  } catch (error) {
    if (!(error instanceof ColorError)) throw error;
    warn(ctx, `bg_color ignored (${error.message})`);
    return "";
  }
}

function picture(source: string, document: Document, ctx: Context, web: Web): string {
  const path = resolve(source, ctx);
  if (path === null) {
    warn(ctx, `bg_image not found: ${JSON.stringify(source)}${leadsOut(source, ctx)}`);
    return "";
  }
  warnTiff(ctx, path, `bg_image ${JSON.stringify(source)}`);
  return `<img alt="" data-bg src="${escapeHtml(web.assetUrl(path))}" style="position:absolute;left:0;top:0;width:${px(document.width)};height:${px(document.height)};max-width:none;pointer-events:none">`;
}

const inName = (said: string) =>
  said.replace(/[^A-Za-z0-9]/gu, odd => `_${odd.codePointAt(0)!.toString(16)}_`);

function section(
  document: Document,
  index: number,
  usual: Look,
  options: WebOptions,
  warnings: string[],
): string {
  const panel = document.panels[index];
  if (panel === undefined)
    throw new ForgeError(
      `panel ${index + 1} does not exist; the document has ${document.panels.length}`,
    );
  const layout = panel.layout === null ? null : (document.layouts[panel.layout] ?? null);
  const look: Look = { ...usual, scheme: seenThrough(usual.scheme, layout?.color_map) };
  const env: RenderEnv = {
    baseDir: options.baseDir,
    assetDirs: options.assetDirs ?? [],
    deckRoot: options.baseDir,
    slideWidth: document.width,
    slideHeight: document.height,
    warnings,
    placed: [],
    scheme: look.scheme,
  };
  const root = child(rootContext(env), dumpDocument(document));
  const ctx = child(
    { ...root, slideNumber: index + 1, pageNumber: pageNumbers(document)[index]! },
    dumpPanel(panel),
  );
  const lang = options.lang ?? document.lang ?? "",
    name = options.pages?.[index] ?? String(index + 1).padStart(2, "0");
  const web: Web = {
    look,
    assetUrl: options.assetUrl ?? dataUri,
    ids: { next: 0 },
    prefix: `${options.prefix ?? "f"}${inName(lang)}-${inName(name)}-`,
    mirror: [1, 1],
    spare: options.spare ?? {},
  };
  const macroWarning = (path: string, message: string) =>
    warnings.push(`[slide ${index + 1}] ${path}: ${message}`);
  const layer = (blocks: readonly Block[], marks: JsonObject, path: string) =>
    renderBlocks(
      expandBlocks(
        blocks.map(block => ({ ...block, _master: true, ...(options.marks ? marks : {}) })),
        macroWarning,
        path,
      ),
      child(ctx, {}, path),
      web,
    );
  const under = panel.master
    ? [
        document.master && (layout?.master ?? true)
          ? layer(document.master.blocks, {}, "master")
          : "",
        layout ? layer(layout.blocks, { _layout: panel.layout }, `layouts/${panel.layout}`) : "",
      ]
    : [];
  const ground: Pick<Layer, "bg_color" | "bg_image"> | undefined =
    [panel, layout, document.master].find(l => l && (l.bg_color !== null || l.bg_image !== null)) ??
    undefined;
  const body = [
    ground?.bg_image ? picture(ground.bg_image, document, ctx, web) : "",
    ...under,
    renderBlocks(expandBlocks(panel.blocks, macroWarning), ctx, web),
  ].join("");
  if (truthy(panel.page_number))
    warn(ctx, "panel page_number is not supported yet; use a run with `field: page` instead");
  const attributes = [`class="slide"`, `data-page="${escapeHtml(name)}"`];
  if (lang) attributes.push(`lang="${escapeHtml(lang)}"`);
  const audience = panel.extra.for;
  if (Array.isArray(audience) && audience.length)
    attributes.push(`data-page-for="${escapeHtml(audience.join(" "))}"`);
  if (panel.hidden) attributes.push("data-hidden");
  const effect = panel.transition?.effect;
  if (typeof effect === "string" && (TRANSITIONS as readonly string[]).includes(effect))
    attributes.push(`data-transition="${effect}"`);
  const style = [
    ...variables(look, Object.keys(layout?.color_map ?? {})),
    background(ground?.bg_color ?? null, ctx),
  ]
    .filter(Boolean)
    .join(";");
  return `<section ${attributes.join(" ")}${style ? ` style="${escapeHtml(style)}"` : ""}>${body}</section>`;
}

export function renderDeckHtml(document: Document, options: WebOptions): WebDeck {
  const look = deckLook(document);
  const warnings: string[] = [];
  const sections = document.panels.map((_, index) =>
    section(document, index, look, options, warnings),
  );
  return { sections, css: css(document, look), script: LINEBREAK_SCRIPT, warnings };
}

export function renderPanelHtml(document: Document, index: number, options: WebOptions): WebPanel {
  const warnings: string[] = [];
  return { html: section(document, index, deckLook(document), options, warnings), warnings };
}

export { SCALE };
