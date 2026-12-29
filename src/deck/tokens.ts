import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type Face,
  FACES,
  readThemeFile,
  type SchemeColor,
  type Theme,
  ThemeError,
  type ThemeFont,
  type Typefaces,
} from "../pptx/theme.ts";
import { parseArgs } from "./args.ts";
import { keepIn } from "./assets.ts";
import { DeckError } from "./error.ts";
import { textAt } from "./read.ts";

export const TOKENS_FILE = "tokens.css";
export const COLOR_TOKENS: readonly (readonly [string, SchemeColor])[] = [
  ["--accent", "accent1"],
  ["--accent-2", "accent2"],
  ["--accent-3", "accent3"],
  ["--accent-4", "accent4"],
  ["--accent-5", "accent5"],
  ["--accent-6", "accent6"],
  ["--text", "tx1"],
  ["--bg", "bg1"],
  ["--text-2", "tx2"],
  ["--bg-2", "bg2"],
  ["--link", "hlink"],
  ["--link-visited", "folHlink"],
];
export const FONT_TOKENS: readonly (readonly [string, ThemeFont])[] = [
  ["--font-heading", "major"],
  ["--font-body", "minor"],
];
const NEW_FILE = `:root{
  --chart-1:var(--accent);
  --chart-2:var(--accent-2);
  --chart-3:var(--accent-3);
  --chart-4:var(--accent-4);
  --chart-5:var(--accent-5);
  --chart-6:var(--accent-6);
}
`;

const YAHEI = "Microsoft YaHei";
const CJK_FAMILIES = new Set([
  "microsoft yahei",
  "microsoft yahei ui",
  "microsoft jhenghei",
  "simsun",
  "nsimsun",
  "simhei",
  "kaiti",
  "fangsong",
  "dengxian",
  "dengxian light",
  "stheiti",
  "stsong",
  "stkaiti",
  "stfangsong",
  "stxihei",
  "source han sans",
  "source han serif",
  "yu gothic",
  "yu mincho",
  "meiryo",
  "ms gothic",
  "ms pgothic",
  "ms mincho",
  "malgun gothic",
  "apple sd gothic neo",
]);
const CJK_NAME =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\s(?:SC|TC|HK|CN|GB|JP|KR)$|\bCJK\b/u;
const FACE_NAME: Readonly<Record<Face, string>> = { latin: "西文字体", ea: "中文字体" };

export type Measured = {
  colors: Record<string, { hex: string; a: number } | null>;
  fonts: Record<string, string[]>;
};
export type Asked = { colors: string[]; fonts: string[] };
export type Palette = { theme: Theme; named: Map<string, SchemeColor>; asides: string[] };

const HELP = `usage: tokens [-h] --from TEMPLATE

把底版的主题色和标题、正文字体读进 tokens.css。之后配色字体只认 tokens.css

options:
  -h, --help       show this help message and exit
  --from TEMPLATE  底版文件，.pptx 或 .potx`;

export function tokensText(root: string): string | null {
  const path = join(root, TOKENS_FILE);
  return existsSync(path) ? textAt(path).replace(/\r\n?/g, "\n") : null;
}

function blanked(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, comment => " ".repeat(comment.length));
}

function declarations(text: string): Map<string, { at: number; length: number }> {
  const out = new Map<string, { at: number; length: number }>();
  for (const found of blanked(text).matchAll(/(--[\w-]+)(\s*:\s*)([^;{}]*)/g)) {
    if (!out.has(found[1]!))
      out.set(found[1]!, {
        at: found.index + found[1]!.length + found[2]!.length,
        length: found[3]!.trimEnd().length,
      });
  }
  return out;
}

export function asked(text: string): Asked {
  const declared = [...declarations(text).keys()];
  const among = (tokens: readonly (readonly [string, string])[]) =>
    declared.filter(name => tokens.some(([token]) => token === name));
  return { colors: among(COLOR_TOKENS), fonts: among(FONT_TOKENS) };
}

export function palette(measured: Measured): Palette {
  const colors: Partial<Record<SchemeColor, string>> = {},
    fonts: Partial<Record<ThemeFont, Typefaces>> = {};
  const named = new Map<string, SchemeColor>();
  const asides: string[] = [];
  for (const [name, color] of Object.entries(measured.colors)) {
    const slot = COLOR_TOKENS.find(([token]) => token === name)![1];
    if (!color) asides.push(`tokens.css 的 ${name} 不是一个颜色，没放进 PPT 的主题`);
    else if (color.a < 0.9999)
      asides.push(`tokens.css 的 ${name} 是半透明的，PPT 的主题色不能带透明度，没放进主题`);
    else {
      colors[slot] = color.hex;
      if (!named.has(color.hex)) named.set(color.hex, slot);
    }
  }
  for (const [name, stack] of Object.entries(measured.fonts)) {
    const faces = typefaces(stack);
    if (Object.keys(faces).length) fonts[FONT_TOKENS.find(([token]) => token === name)![1]] = faces;
  }
  return { theme: { colors, fonts }, named, asides };
}

function isCjk(family: string): boolean {
  return CJK_FAMILIES.has(family.toLowerCase()) || CJK_NAME.test(family);
}

function isYahei(family: string): boolean {
  return family.toLowerCase() === YAHEI.toLowerCase();
}

export function typefaces(stack: readonly string[]): Typefaces {
  const latin = stack.find(family => !isCjk(family));
  const ea = stack.some(isYahei) ? YAHEI : stack.find(isCjk);
  return { ...(latin && { latin }), ...(ea && { ea }) };
}

function stackOf({ latin, ea }: Typefaces): string[] {
  const order = latin && isCjk(latin) ? [ea, latin] : [latin, ea];
  return [...new Set(order)].filter(
    (family): family is string => !!family && !(ea && family !== ea && isYahei(family)),
  );
}

export function againstTemplate(theme: Theme, template: Theme): string[] {
  const colors = COLOR_TOKENS.flatMap(([name, slot]) => {
    const ours = theme.colors[slot],
      theirs = template.colors[slot];
    return ours && theirs && ours !== theirs ? [`${name} 是 #${ours}，底版的是 #${theirs}`] : [];
  });
  const fonts = FONT_TOKENS.flatMap(([name, slot]) =>
    FACES.flatMap(face => {
      const ours = theme.fonts[slot]?.[face],
        theirs = template.fonts[slot]?.[face];
      return ours && theirs && ours !== theirs
        ? [`${name} 的${FACE_NAME[face]}是 ${ours}，底版的是 ${theirs}`]
        : [];
    }),
  );
  return [...colors, ...fonts];
}

export function templateTheme(path: string): Theme | string {
  try {
    return readThemeFile(readFileSync(path));
  } catch (e) {
    if (!(e instanceof ThemeError)) throw e;
    return e.message;
  }
}

function quoted(family: string): string {
  return `"${family.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function fromTheme(theme: Theme): [string, string][] {
  const colors = COLOR_TOKENS.flatMap(([name, slot]): [string, string][] =>
    theme.colors[slot] ? [[name, `#${theme.colors[slot]}`]] : [],
  );
  const fonts = FONT_TOKENS.flatMap(([name, slot]): [string, string][] => {
    const families = stackOf(theme.fonts[slot] ?? {});
    return families.length ? [[name, [...families.map(quoted), "sans-serif"].join(",")]] : [];
  });
  return [...colors, ...fonts];
}

function withValues(text: string, values: [string, string][]): string {
  let out = text;
  const missing: [string, string][] = [];
  for (const [name, value] of values) {
    const found = declarations(out).get(name);
    if (found) out = out.slice(0, found.at) + value + out.slice(found.at + found.length);
    else missing.push([name, value]);
  }
  if (!missing.length) return out;
  const lines = missing.map(([name, value]) => `  ${name}:${value};\n`).join("");
  const open = /:root\s*\{/.exec(blanked(out));
  const close = open ? blanked(out).indexOf("}", open.index) : -1;
  if (close < 0) return `${out}${out && !out.endsWith("\n") ? "\n" : ""}:root{\n${lines}}\n`;
  const body = out.slice(0, close).trimEnd();
  return `${body}${/[;{]$/.test(body) ? "" : ";"}\n${lines}${out.slice(close)}`;
}

export function main(root: string, argv: string[]): void {
  const a = parseArgs(HELP, [{ long: "--from", takes: true }], argv);
  if (a === null) return console.log(HELP);
  const from = a.get("--from") as string | undefined;
  if (from === undefined)
    throw new DeckError("要写从哪份底版读：bun skeleton/cli.js tokens --from <底版.pptx>");
  const path = resolve(root, from);
  if (!existsSync(path) || !statSync(path).isFile()) throw new DeckError(`底版文件不存在：${from}`);
  const theme = templateTheme(path);
  if (typeof theme === "string")
    throw new DeckError(
      `读不出 ${from} 的主题：${theme}。要一个 PowerPoint 存出来的 .pptx 或 .potx`,
    );
  const values = fromTheme(theme);
  if (!values.length) throw new DeckError(`${from} 的主题里没读到颜色和字体，没改 ${TOKENS_FILE}`);
  keepIn(root, [TOKENS_FILE]);
  const before = tokensText(root);
  writeFileSync(join(root, TOKENS_FILE), withValues(before ?? NEW_FILE, values));
  console.log(
    `${before === null ? "新建了" : "已更新"} ${TOKENS_FILE}：${values.length} 个变量来自 ${from}`,
  );
  for (const [name, value] of values) console.log(`  ${name}: ${value}`);
  const absent = [...COLOR_TOKENS, ...FONT_TOKENS]
    .map(([name]) => name)
    .filter(name => !values.some(([given]) => given === name));
  if (absent.length) console.log(`底版里没读到、没动的：${absent.join("  ")}`);
  if (before === null)
    console.log(
      `注意，这份稿子以前没有 ${TOKENS_FILE}。有了它，页面的底色、字色、字体先按它走，theme.css 里写了的照旧盖过它`,
    );
  console.log("跑 bun skeleton/cli.js build 看网页，pptx 转出来的主题就是这一套");
}
