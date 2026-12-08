import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { children, find, findAll, parse } from "./forge.ts";
import { type Deck, REPO, ZH } from "./harness.ts";

const EMPTY_TEMPLATE = join(REPO, "src", "pptx", "pptx-defaults", "default.pptx");
const SLOTS = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"] as const;
const BRAND = ["101820", "FFFDF8", "5B6770", "EEF1F4", "C8102E", "00857C", "F2A900", "6D2077", "0077C8", "8C8279", "0057B8", "7A4B94"] as const;
export const BRAND_SLOTS = Object.fromEntries(SLOTS.map((slot, k) => [slot, BRAND[k]!]));
const BRAND_FONTS = { major: ["Georgia", "Songti SC"], minor: ["Verdana", ""] } as const;
export const NEW_DECK_SLOTS = {
  dk1: "1A1A1A", lt1: "FFFFFF", dk2: "666666", lt2: "F6F7F9", accent1: "2457D6", accent2: "12A594",
  accent3: "F59F00", accent4: "E5484D", accent5: "8E4EC6", accent6: "6B7280", hlink: "2457D6", folHlink: "6B7280",
};

type Template = { swapped?: boolean; asPotx?: boolean };

function swap(text: string, from: string | RegExp, to: string): string {
  const out = text.replace(from, to);
  if (out === text) throw new Error(`做测试底版时没找到：${from}`);
  return out;
}

export function brandTemplate({ swapped = false, asPotx = false }: Template = {}): Uint8Array {
  const entries = unzipSync(readFileSync(EMPTY_TEMPLATE));
  let theme = strFromU8(entries["ppt/theme/theme1.xml"]!);
  SLOTS.forEach((slot, k) => {
    theme = swap(theme, new RegExp(`<a:${slot}>.*?</a:${slot}>`), `<a:${slot}><a:srgbClr val="${BRAND[k]}"/></a:${slot}>`);
  });
  for (const [tag, [latin, ea]] of [["majorFont", BRAND_FONTS.major], ["minorFont", BRAND_FONTS.minor]] as const) {
    theme = swap(theme, new RegExp(`<a:${tag}><a:latin typeface="[^"]*"/><a:ea typeface=""/>`), `<a:${tag}><a:latin typeface="${latin}"/><a:ea typeface="${ea}"/>`);
  }
  entries["ppt/theme/theme1.xml"] = strToU8(theme);
  if (swapped) {
    entries["ppt/slideMasters/slideMaster1.xml"] = strToU8(swap(strFromU8(entries["ppt/slideMasters/slideMaster1.xml"]!), 'bg1="lt1" tx1="dk1"', 'bg1="dk1" tx1="lt1"'));
  }
  if (asPotx) {
    entries["[Content_Types].xml"] = strToU8(swap(strFromU8(entries["[Content_Types].xml"]!), "presentationml.presentation.main+xml", "presentationml.template.main+xml"));
  }
  return zipSync(entries);
}

export function declared(css: string): Record<string, string> {
  return Object.fromEntries([...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map(m => [m[1]!, m[2]!.trim()]));
}

export function pptxTheme(path: string): { slots: Record<string, string>; latin: string[]; ea: string[] } {
  const elements = find(parse(unzipSync(readFileSync(path))["ppt/theme/theme1.xml"]!), "a:themeElements");
  const face = (tag: string) => ["a:majorFont", "a:minorFont"].map(font => find(find(find(elements, "a:fontScheme"), font), tag)!.getAttribute("typeface")!);
  return {
    slots: Object.fromEntries(children(find(elements, "a:clrScheme")).map(slot => [slot.localName!, children(slot)[0]!.getAttribute("lastClr") ?? children(slot)[0]!.getAttribute("val")!])),
    latin: face("a:latin"),
    ea: face("a:ea"),
  };
}

export function colorsIn(path: string, part: RegExp): { scheme: string[]; rgb: string[] } {
  const files = unzipSync(readFileSync(path));
  const roots = Object.keys(files).filter(name => part.test(name)).map(name => parse(files[name]!));
  const values = (tag: string) => [...new Set(roots.flatMap(root => findAll(root, `.//${tag}`).map(color => color.getAttribute("val")!)))].sort();
  return { scheme: values("a:schemeClr"), rgb: values("a:srgbClr") };
}

type Converted = { out: string; forge: Record<string, any>; text: string };

export function convert(deck: Deck, ...args: string[]): Converted {
  const out = deck.runOk("pptx", "--keep", "--lang", ZH, ...args);
  const work = /^中间文件在 (.+)$/m.exec(out)![1]!;
  const text = readFileSync(join(work, `${ZH}.forge`), "utf8");
  return { out, forge: JSON.parse(text), text };
}

export function retoken(deck: Deck, from: string, to: string): void {
  const css = deck.read("tokens.css");
  if (!css.includes(from)) throw new Error(`tokens.css 里没有 ${from}`);
  deck.write("tokens.css", css.replace(from, to));
}

export const panel = (doc: any, title: string) => doc.panels.find((p: any) => p.title === title);
