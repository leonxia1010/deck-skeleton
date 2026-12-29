import { strFromU8, unzipSync } from "fflate";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WORD_CHARS } from "../deck/chars.ts";
import { DeckError, plainMessage } from "../deck/error.ts";
import { textAt } from "../deck/read.ts";
import type { Convert } from "../pptx/layer.ts";
import { find, findAll } from "../pptx/oxml.ts";
import { NS, type PartName, REL } from "../pptx/package.ts";
import { Presentation } from "../pptx/presentation.ts";
import { readSections } from "../pptx/sections.ts";
import { morphed, type Names, readSlide, type Slide, slideParts } from "../pptx/slide.ts";
import { DECK_FILE, isRaw, type From, type Raw } from "./deck.ts";
import { formatForge } from "./format.ts";
import { listed, refKey, themeOf } from "./import.ts";
import { TRANSITIONS } from "./motion.ts";
import { writePages } from "./pages.ts";
import { startsIn } from "./sections.ts";

const NAME_LENGTH = 24;
const UNNAMED = new RegExp(`[^${WORD_CHARS}]+`, "gu");

const ZIP = [0x50, 0x4b],
  OLD_OFFICE = [0xd0, 0xcf, 0x11, 0xe0];
const AGAIN = "重新拿一份完整的再导入";
const REPAIR =
  "在 PowerPoint 里打开它，另存一份新的 .pptx 再导入；PowerPoint 也打不开，就换一份没坏的";
const KINDS: readonly (readonly [mark: string, what: string])[] = [
  [
    "presentationml.slideshow.main",
    "放映文件（.ppsx）。在 PowerPoint 里打开它，另存为 .pptx 再导入",
  ],
  [
    "powerpoint.slideshow.macroEnabled.main",
    "放映文件（.ppsm）。在 PowerPoint 里打开它，另存为 .pptx 再导入",
  ],
  [
    "presentationml.template.main",
    " PowerPoint 模板（.potx）。在 PowerPoint 里打开它，另存为 .pptx 再导入",
  ],
  [
    "powerpoint.template.macroEnabled.main",
    " PowerPoint 模板（.potm）。在 PowerPoint 里打开它，另存为 .pptx 再导入",
  ],
  ["wordprocessingml.document.main", " Word 文件，不是 PPTX。看看是不是拿错了文件"],
  ["spreadsheetml.sheet.main", " Excel 文件，不是 PPTX。看看是不是拿错了文件"],
];

type Say = (line: string) => void;

export type Source = Readonly<{ presentation: Presentation; slides: readonly Slide[] }>;
type Sections = ReturnType<typeof readSections>;

class Damaged extends Error {}

export function reading<T>(given: string, what: string, read: () => T): T {
  try {
    return read();
  } catch (cause) {
    throw unread(given, what, cause);
  }
}

export function unread(given: string, what: string, cause: unknown): unknown {
  if (plainMessage(cause) !== null) return cause;
  const why = cause instanceof Damaged ? cause.message : `${what}的内容断了或者写坏了`;
  return new DeckError(`打不开原稿 ${given}：${why}。${REPAIR}`, { cause });
}

const starts = (bytes: Uint8Array, head: readonly number[]) =>
  head.every((byte, k) => bytes[k] === byte);

function stranger(bytes: Uint8Array): string {
  if (!bytes.length) return `文件是空的，0 字节。${AGAIN}`;
  if (starts(bytes, OLD_OFFICE)) {
    if (Buffer.from(bytes).includes(Buffer.from("EncryptedPackage", "utf16le")))
      return "它设了打开密码。在 PowerPoint 里去掉密码，另存一份再导入";
    return "它是老格式的 Office 文件（.ppt 这一类），改扩展名没有用。在 PowerPoint 里打开它，另存为 .pptx 再导入";
  }
  if (!starts(bytes, ZIP)) return "它不是 PPTX 文件。看看是不是拿错了文件";
  try {
    const files = unzipSync(bytes),
      text = (name: string) => strFromU8(files[name] ?? new Uint8Array());
    const types = text("[Content_Types].xml");
    const [, what] = KINDS.find(([mark]) => types.includes(mark)) ?? [];
    if (what) return `它是${what}`;
    if (text("_rels/.rels").includes("purl.oclc.org"))
      return "它是「Strict Open XML 演示文稿」，读不了这一种。在 PowerPoint 里打开它，另存为普通的「PowerPoint 演示文稿（.pptx）」再导入";
    return types.includes("presentationml")
      ? `里面的目录写坏了。${REPAIR}`
      : "它是个压缩包，但里面不是 PPTX。看看是不是拿错了文件";
  } catch {
    return `文件不完整，多半没下载完或没同步完。${AGAIN}`;
  }
}

export function openSource(path: string, given: string, convert: Convert): Presentation {
  const bytes = readFileSync(path);
  try {
    return Presentation.open(bytes, path, convert);
  } catch (cause) {
    throw new DeckError(`打不开原稿 ${given}：${stranger(bytes)}`, { cause });
  }
}

function hasShapes({ pkg }: Presentation, part: PartName): boolean {
  const data = find(pkg.xml(part).documentElement!, "p:cSld");
  return !!data && !!find(data, "p:spTree");
}

function checkShell(presentation: Presentation): void {
  const { pkg, part, root } = presentation;
  const size = find(root, "p:sldSz");
  if (!["cx", "cy"].every(side => Number(size?.getAttribute(side)) > 0))
    throw new Damaged("文件里没写页面多大");
  const list = find(root, "p:sldMasterIdLst");
  const masters = (list ? findAll(list, "p:sldMasterId") : []).map(
    entry =>
      pkg.rels(part).find(({ id }) => id === entry.getAttributeNS(NS.r, "id"))?.target as
        | PartName
        | undefined,
  );
  if (!masters.length || masters.includes(undefined)) throw new Damaged("母版不在文件里");
  for (const master of masters as PartName[]) {
    const [theme] = pkg.related(master, REL.theme);
    if (!theme || !find(pkg.xml(theme).documentElement!, "a:themeElements"))
      throw new Damaged("主题（整份稿子的配色和字体）不在文件里");
    if (!hasShapes(presentation, master)) throw new Damaged("母版的内容不完整");
  }
  if (
    !presentation
      .layouts()
      .every(
        layout =>
          pkg.related(layout.part, REL.slideMaster).length && hasShapes(presentation, layout.part),
      )
  )
    throw new Damaged("有的版式内容不完整");
}

function checkSlide(
  presentation: Presentation,
  part: PartName | undefined,
  where: string,
): PartName {
  if (!part) throw new Damaged(`${where}的内容不在文件里`);
  if (!hasShapes(presentation, part)) throw new Damaged(`${where}的内容不完整`);
  const [layout] = presentation.pkg.related(part, REL.slideLayout);
  if (!layout || !presentation.layouts().some(known => known.part === layout))
    throw new Damaged(`${where}用的版式不在文件里`);
  return part;
}

export function readSource(presentation: Presentation, given: string, lang: string): Source {
  reading(given, "母版和版式", () => checkShell(presentation));
  const parts = slideParts(presentation);
  if (!parts.length)
    throw new DeckError(
      `原稿 ${given} 里一页都没有。只要它的母版和版式，先新建稿子，再跑 import-template`,
    );
  const names: Names = { used: new Set(), origins: new Map() };
  const slides = parts.map((part, k) => {
    const where = `第 ${k + 1} 页`;
    return reading(given, where, () =>
      readSlide(
        presentation,
        checkSlide(presentation, part, where),
        where,
        master => themeOf(presentation, [lang], master),
        names,
      ),
    );
  });
  return { presentation, slides: morphed(slides, names) };
}

export function layoutsOnPages({ presentation, slides }: Source): Set<string> {
  const used = new Set(slides.map(slide => slide.layout));
  return new Set(
    listed(presentation).flatMap(([layout, from]) => (used.has(layout.part) ? [refKey(from)] : [])),
  );
}

export function importSlides(
  root: string,
  { presentation, slides }: Source,
  changedLayers: number,
  print: Say = line => console.log(line),
): number {
  const say: Say = line => print(line.replace(/\s*\n\s*/g, " "));
  const deck = JSON.parse(textAt(join(root, DECK_FILE))) as Raw;
  const lang = (deck.langs as string[])[0]!;
  const named = new Map(
    Object.entries(isRaw(deck.layouts) ? deck.layouts : {}).map(([name, layer]) => [
      refKey((layer as Raw).from as From),
      name,
    ]),
  );
  const layouts = new Map(
    listed(presentation).map(([layout, from]) => [layout.part, named.get(refKey(from))!]),
  );
  for (const slide of slides)
    for (const [key, image] of slide.images) {
      const file = join(root, ...key.split("/"));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, image.bytes);
    }
  mkdirSync(join(root, "pages"), { recursive: true });
  const names = pageNames(slides.map(slide => slide.title)),
    sections = readSections(presentation),
    starts = startsIn(sections);
  writePages(
    root,
    slides.map((slide, k) => ({
      file: `pages/00-${names[k]}.forge`,
      text: formatForge(pageOf(slide, layouts.get(slide.layout)!, lang, starts.get(k))),
    })),
  );
  report(slides, changedLayers, say, sections, starts.size);
  return slides.length;
}

const carried = ({ transition }: Slide) =>
  (TRANSITIONS as readonly (string | null)[]).includes(transition);

function pageOf(slide: Slide, layout: string, lang: string, section: string | undefined): Raw {
  return {
    ...(section === undefined ? {} : { section }),
    layout,
    ...(slide.hidden ? { hidden: true } : {}),
    ...(slide.master ? {} : { master: false }),
    ...(carried(slide) ? { transition: slide.transition! } : {}),
    ...(slide.bg === null ? {} : { bg_color: slide.bg }),
    [lang]: {
      ...(slide.title === null ? {} : { title: slide.title }),
      blocks: slide.blocks as Raw[],
      ...(slide.notes ? { notes: [{ text: slide.notes }] } : {}),
    },
  };
}

function pageNames(titles: readonly (string | null)[]): string[] {
  const used = new Set<string>();
  return titles.map(title => {
    const base =
      Array.from((title ?? "").normalize().replace(UNNAMED, "-"))
        .slice(0, NAME_LENGTH)
        .join("")
        .replace(/^-+|-+$/g, "") || "page";
    let name = base;
    for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base}-${k}`;
    used.add(name.toLowerCase());
    return name;
  });
}

function report(
  slides: readonly Slide[],
  changedLayers: number,
  say: Say,
  sections: Sections,
  carriedSections: number,
): void {
  const hidden = slides.filter(slide => slide.hidden).length;
  const missed = slides.reduce((sum, slide) => sum + slide.kept.length, 0);
  const changed = slides.reduce(
    (sum, slide) =>
      sum + slide.warnings.length + (slide.transition === null || carried(slide) ? 0 : 1),
    changedLayers,
  );
  const verdict = missed
    ? `有 ${missed} 块没搬过来，页面上原来的位置放了虚线框，只有对内版看得到`
    : changed
      ? `每一块都在，有 ${changed} 处和原稿不一样，清单里一条一条写了`
      : "每一块都搬过来了";
  say(`搬了 ${slides.length} 页${hidden ? `，其中 ${hidden} 页是隐藏的` : ""}。${verdict}`);
  if (carriedSections) say(`分成 ${carriedSections} 节，节名照原稿`);
  for (const { name } of sections.filter(s => !s.slides.length))
    say(`注意，「${name}」这一节一页都没有，没搬`);
  slides.forEach((slide, k) => {
    say(
      `第 ${k + 1} 页${slide.title === null ? "" : `「${slide.title}」`}：搬了 ${slide.blocks.filter(block => block.for === undefined).length} 块${slide.kept.length ? `，没搬 ${slide.kept.length} 块` : ""}${slide.notes ? "，有讲稿" : ""}`,
    );
    for (const { name, why } of slide.kept) say(`  没搬：第 ${k + 1} 页的「${name}」，${why}`);
    if (slide.transition !== null && !carried(slide))
      say(`  注意，第 ${k + 1} 页：翻页效果「${slide.transition}」没有对应的，没搬`);
    for (const warning of slide.warnings) say(`  注意，${warning}`);
  });
}
