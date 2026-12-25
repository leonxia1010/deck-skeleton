import { ParseError } from "@xmldom/xmldom";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WORD_CHARS } from "../deck/chars.ts";
import { DeckError } from "../deck/error.ts";
import { Presentation } from "../pptx/presentation.ts";
import { readSlide, type Slide, slideParts } from "../pptx/slide.ts";
import { DECK_FILE, isRaw, type From, type Raw } from "./deck.ts";
import { formatForge } from "./format.ts";
import { listed, refKey, themeOf } from "./import.ts";
import { TRANSITIONS } from "./motion.ts";
import { writePages } from "./pages.ts";

const NAME_LENGTH = 24;
const UNNAMED = new RegExp(`[^${WORD_CHARS}]+`, "gu");

type Say = (line: string) => void;

export type Source = Readonly<{ presentation: Presentation; slides: readonly Slide[] }>;

function opened<T>(given: string, read: () => T, broken: (error: unknown) => boolean): T {
  try {
    return read();
  } catch (error) {
    if (!broken(error)) throw error;
    throw new DeckError(`打不开原稿 ${given}：${error instanceof Error ? error.message : String(error)}`);
  }
}

export function readSource(path: string, given: string, lang: string): Source {
  const presentation = opened(given, () => Presentation.open(readFileSync(path), path), () => true);
  const parts = slideParts(presentation);
  if (!parts.length) throw new DeckError(`原稿 ${given} 里一页都没有。只要它的母版和版式，先新建稿子，再跑 import-template`);
  const theme = themeOf(presentation, [lang]);
  const slides = opened(given, () => parts.map((part, k) => readSlide(presentation, part, `第 ${k + 1} 页`, theme)), error => error instanceof ParseError);
  return { presentation, slides };
}

export function importSlides(root: string, { presentation, slides }: Source, print: Say = line => console.log(line)): number {
  const say: Say = line => print(line.replace(/\s*\n\s*/g, " "));
  const deck = JSON.parse(readFileSync(join(root, DECK_FILE), "utf8")) as Raw;
  const lang = (deck.langs as string[])[0]!;
  const named = new Map(Object.entries(isRaw(deck.layouts) ? deck.layouts : {}).map(([name, layer]) => [refKey((layer as Raw).from as From), name]));
  const layouts = new Map(listed(presentation).map(([layout, from]) => [layout.part, named.get(refKey(from))!]));
  for (const slide of slides) for (const [key, image] of slide.images) {
    const file = join(root, ...key.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, image.bytes);
  }
  mkdirSync(join(root, "pages"), { recursive: true });
  const names = pageNames(slides.map(slide => slide.title));
  writePages(root, slides.map((slide, k) => ({ file: `pages/00-${names[k]}.forge`, text: formatForge(pageOf(slide, layouts.get(slide.layout)!, lang)) })));
  report(slides, say);
  return slides.length;
}

const carried = ({ transition }: Slide) => (TRANSITIONS as readonly (string | null)[]).includes(transition);

function pageOf(slide: Slide, layout: string, lang: string): Raw {
  return {
    layout,
    ...(slide.hidden ? { hidden: true } : {}),
    ...(slide.master ? {} : { master: false }),
    ...(carried(slide) ? { transition: slide.transition! } : {}),
    ...(slide.bg === null ? {} : { bg_color: slide.bg }),
    [lang]: { ...(slide.title === null ? {} : { title: slide.title }), blocks: slide.blocks as Raw[], ...(slide.notes ? { notes: [{ text: slide.notes }] } : {}) },
  };
}

function pageNames(titles: readonly (string | null)[]): string[] {
  const used = new Set<string>();
  return titles.map(title => {
    const base = Array.from((title ?? "").normalize().replace(UNNAMED, "-")).slice(0, NAME_LENGTH).join("").replace(/^-+|-+$/g, "") || "page";
    let name = base;
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base}-${k}`;
    used.add(name.toLowerCase());
    return name;
  });
}

function report(slides: readonly Slide[], say: Say): void {
  const hidden = slides.filter(slide => slide.hidden).length;
  const missed = slides.reduce((sum, slide) => sum + slide.kept.length, 0);
  say(`搬了 ${slides.length} 页${hidden ? `，其中 ${hidden} 页是隐藏的` : ""}。${missed ? `有 ${missed} 块没搬过来，页面上原来的位置放了虚线框，只有对内版看得到` : "每一块都搬过来了"}`);
  slides.forEach((slide, k) => {
    say(`第 ${k + 1} 页${slide.title === null ? "" : `「${slide.title}」`}：搬了 ${slide.blocks.filter(block => block.for === undefined).length} 块${slide.kept.length ? `，没搬 ${slide.kept.length} 块` : ""}${slide.notes ? "，有讲稿" : ""}`);
    for (const { name, why } of slide.kept) say(`  没搬：第 ${k + 1} 页的「${name}」，${why}`);
    if (slide.transition !== null && !carried(slide)) say(`  注意，第 ${k + 1} 页：翻页效果「${slide.transition}」没有对应的，没搬`);
    for (const warning of slide.warnings) say(`  注意，${warning}`);
  });
}
