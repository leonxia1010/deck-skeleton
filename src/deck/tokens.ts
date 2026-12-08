import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readThemeFile, type SchemeColor, type Theme, ThemeError, type ThemeFont, type ThemeRead } from "../pptx/theme.ts";

export const TOKENS_FILE = "tokens.css";
export const COLOR_TOKENS: readonly (readonly [string, SchemeColor])[] = [
  ["--text", "tx1"], ["--bg", "bg1"], ["--text-2", "tx2"], ["--bg-2", "bg2"],
  ["--accent", "accent1"], ["--chart-2", "accent2"], ["--chart-3", "accent3"], ["--chart-4", "accent4"], ["--chart-5", "accent5"], ["--chart-6", "accent6"],
  ["--link", "hlink"], ["--link-visited", "folHlink"],
];
export const FONT_TOKENS: readonly (readonly [string, ThemeFont])[] = [["--font-heading", "major"], ["--font-body", "minor"]];

export type Measured = { colors: Record<string, { hex: string; a: number } | null>; fonts: Record<string, string | null> };
export type Asked = { colors: string[]; fonts: string[] };
export type Palette = { theme: Theme; named: Map<string, SchemeColor>; asides: string[] };

export function tokensText(root: string): string | null {
  const path = join(root, TOKENS_FILE);
  return existsSync(path) ? readFileSync(path, "utf8").replace(/\r\n?/g, "\n") : null;
}

function blanked(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, comment => " ".repeat(comment.length));
}

function declarations(text: string): Map<string, { at: number; length: number }> {
  const out = new Map<string, { at: number; length: number }>();
  for (const found of blanked(text).matchAll(/(--[\w-]+)(\s*:\s*)([^;{}]*)/g)) {
    if (!out.has(found[1]!)) out.set(found[1]!, { at: found.index + found[1]!.length + found[2]!.length, length: found[3]!.trimEnd().length });
  }
  return out;
}

export function asked(text: string): Asked {
  const declared = [...declarations(text).keys()];
  const among = (tokens: readonly (readonly [string, string])[]) => declared.filter(name => tokens.some(([token]) => token === name));
  return { colors: among(COLOR_TOKENS), fonts: among(FONT_TOKENS) };
}

export function palette(measured: Measured): Palette {
  const colors: Partial<Record<SchemeColor, string>> = {}, fonts: Partial<Record<ThemeFont, string>> = {};
  const named = new Map<string, SchemeColor>();
  const asides: string[] = [];
  for (const [name, color] of Object.entries(measured.colors)) {
    const slot = COLOR_TOKENS.find(([token]) => token === name)![1];
    if (!color) asides.push(`tokens.css 的 ${name} 不是一个颜色，没放进 PPT 的主题`);
    else if (color.a < 0.9999) asides.push(`tokens.css 的 ${name} 是半透明的，PPT 的主题色不能带透明度，没放进主题`);
    else {
      colors[slot] = color.hex;
      if (!named.has(color.hex)) named.set(color.hex, slot);
    }
  }
  for (const [name, family] of Object.entries(measured.fonts)) {
    if (family) fonts[FONT_TOKENS.find(([token]) => token === name)![1]] = family;
  }
  return { theme: { colors, fonts }, named, asides };
}

export function againstTemplate(theme: Theme, template: ThemeRead): string[] {
  const colors = COLOR_TOKENS.flatMap(([name, slot]) => {
    const ours = theme.colors[slot], theirs = template.colors[slot];
    return ours && theirs && ours !== theirs ? [`${name} 是 #${ours}，底版的是 #${theirs}`] : [];
  });
  const fonts = FONT_TOKENS.flatMap(([name, slot]) => {
    const ours = theme.fonts[slot], theirs = template.fonts[slot]?.latin;
    return ours && theirs && ours !== theirs ? [`${name} 是 ${ours}，底版的是 ${theirs}`] : [];
  });
  return [...colors, ...fonts];
}

export function templateTheme(path: string): ThemeRead | string {
  try {
    return readThemeFile(readFileSync(path));
  } catch (e) {
    if (!(e instanceof ThemeError)) throw e;
    return e.message;
  }
}
