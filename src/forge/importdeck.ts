import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DeckError } from "../deck/error.ts";
import { Presentation } from "../pptx/presentation.ts";
import { readSlide, type Slide, slideParts } from "../pptx/slide.ts";
import { DECK_FILE, isRaw, type From, type Raw } from "./deck.ts";
import { formatForge } from "./format.ts";
import { listed, refKey, themeOf } from "./import.ts";
import { writePages } from "./pages.ts";

type Say = (line: string) => void;

export function openDeck(path: string, given: string): Presentation {
  let presentation: Presentation;
  try {
    presentation = Presentation.open(readFileSync(path), path);
  } catch (error) {
    throw new DeckError(`打不开原稿 ${given}：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!slideParts(presentation).length) throw new DeckError(`原稿 ${given} 里一页都没有。只要它的母版和版式，先新建稿子，再跑 import-template`);
  return presentation;
}

export function importSlides(root: string, presentation: Presentation, print: Say = line => console.log(line)): number {
  const say: Say = line => print(line.replace(/\s*\n\s*/g, " "));
  const deck = JSON.parse(readFileSync(join(root, DECK_FILE), "utf8")) as Raw;
  const lang = (deck.langs as string[])[0]!;
  const theme = themeOf(presentation, [lang]);
  const named = new Map(Object.entries(isRaw(deck.layouts) ? deck.layouts : {}).map(([name, layer]) => [refKey((layer as Raw).from as From), name]));
  const layouts = new Map(listed(presentation).map(([layout, from]) => [layout.part, named.get(refKey(from))!]));
  const slides = slideParts(presentation).map((part, k) => readSlide(presentation, part, `第 ${k + 1} 页`, theme));
  for (const slide of slides) for (const [key, image] of slide.images) {
    const file = join(root, ...key.split("/"));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, image.bytes);
  }
  mkdirSync(join(root, "pages"), { recursive: true });
  const names = pageNames(slides.map(() => null));
  writePages(root, slides.map((slide, k) => ({ file: `pages/00-${names[k]}.forge`, text: formatForge(pageOf(slide, layouts.get(slide.layout)!, lang)) })));
  report(slides, say);
  return slides.length;
}

function pageOf(slide: Slide, layout: string, lang: string): Raw {
  return {
    layout,
    ...(slide.hidden ? { hidden: true } : {}),
    ...(slide.master ? {} : { master: false }),
    ...(slide.bg === null ? {} : { bg_color: slide.bg }),
    [lang]: { blocks: slide.blocks as Raw[], ...(slide.notes ? { notes: [{ text: slide.notes }] } : {}) },
  };
}

function pageNames(titles: readonly (string | null)[]): string[] {
  const used = new Set<string>();
  return titles.map(title => {
    const base = title || "page";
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
    say(`第 ${k + 1} 页：搬了 ${slide.blocks.filter(block => block.for === undefined).length} 块${slide.kept.length ? `，没搬 ${slide.kept.length} 块` : ""}${slide.notes ? "，有讲稿" : ""}`);
    for (const { name, why } of slide.kept) say(`  没搬：第 ${k + 1} 页的「${name}」，${why}`);
    for (const warning of slide.warnings) say(`  注意，${warning}`);
  });
}
