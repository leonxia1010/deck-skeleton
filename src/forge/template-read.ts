import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { LayerImage } from "../pptx/image-file.ts";
import { type Layer as Read, readPart } from "../pptx/layer.ts";
import { swapOn } from "../pptx/masters.ts";
import { type PartName, REL } from "../pptx/package.ts";
import { firstMaster, type Layout, type Presentation } from "../pptx/presentation.ts";
import type { Kept, Slot } from "../pptx/reader.ts";
import { nonVisual, topShapes } from "../pptx/shape-tree.ts";
import { openTemplate } from "../pptx/template.ts";
import {
  type ColorMap,
  readTheme,
  scriptFace,
  type Theme,
  THEME_FONTS,
  type Typefaces,
} from "../pptx/theme.ts";
import { type Deck, type From, isRaw, type Json, type Layer, type Raw } from "./deck.ts";
import { converting } from "./pictures.ts";
import { without } from "./walk.ts";

export type Piece = {
  name: string | null;
  from: From | null;
  alias: string | null;
  colorMap: ColorMap | null;
  repainted: boolean;
  bg: string | null;
  bgImage: string | null;
  master: boolean;
  blocks: Raw[];
  kept: Kept[];
  warnings: string[];
  images: Map<string, LayerImage>;
  pageNumber: Slot | null;
};

export const fromTemplate = (b: Json) => isRaw(b) && (b.from !== undefined || b.keep !== undefined);
const refOf = (name: string, nth: number): From => (nth === 1 ? name : { name, nth });

export const refKey = (from: From) =>
  JSON.stringify(typeof from === "string" ? [from, 1] : [from.name, from.nth]);

const SCRIPTS: readonly (readonly [RegExp, string])[] = [
  [/^zh[-_](tw|hk|mo|hant)/i, "Hant"],
  [/^zh/i, "Hans"],
  [/^ja/i, "Jpan"],
  [/^ko/i, "Hang"],
];

export function themeOf(
  presentation: Presentation,
  langs: readonly string[],
  master?: PartName,
): Theme {
  const theme = readTheme(presentation.pkg, presentation.part, master);
  const script = langs.flatMap(lang =>
    SCRIPTS.filter(([pattern]) => pattern.test(lang)).map(([, name]) => name),
  )[0];
  const fonts = THEME_FONTS.flatMap(name => {
    const own: Typefaces = theme.fonts[name] ?? {};
    const ea =
      own.ea ||
      (script ? scriptFace(presentation.pkg, presentation.part, name, script, master) : undefined);
    const faces = { ...own, ...(ea ? { ea } : {}) };
    return Object.keys(faces).length ? [[name, faces] as const] : [];
  });
  return { colors: theme.colors, fonts: Object.fromEntries(fonts) };
}

export function listed(presentation: Presentation): [Layout, From][] {
  const count = new Map<string, number>();
  return presentation.layouts().map(layout => {
    count.set(layout.name, (count.get(layout.name) ?? 0) + 1);
    return [layout, refOf(layout.name, count.get(layout.name)!)];
  });
}

function piece(read: Read, name: string | null, master: boolean, from: From | null = null): Piece {
  return {
    name,
    from,
    alias: null,
    colorMap: null,
    repainted: false,
    bg: read.bg,
    bgImage: read.bgImage,
    master,
    blocks: read.blocks as Raw[],
    kept: [...read.kept],
    warnings: [...read.warnings],
    images: new Map(read.images),
    pageNumber: read.pageNumber,
  };
}

function fixedNames(
  presentation: Presentation,
  master: PartName,
  usual: Read,
  swapped: Read,
): string[] {
  const names = new Map(
    topShapes(presentation.pkg.xml(master).documentElement!).map(shape => {
      const { id, name } = nonVisual(shape);
      return [id, name || "没有名字的形状"];
    }),
  );
  return [
    ...new Set(
      usual.blocks.flatMap((block, k) =>
        isDeepStrictEqual(block, swapped.blocks[k]) ? [] : [names.get(block.from as number)!],
      ),
    ),
  ];
}

function layoutPiece(
  presentation: Presentation,
  layout: Layout,
  from: From,
  theme: Theme,
  mapped = true,
): Piece {
  const where = `模板版式「${layout.name}」${typeof from === "string" ? "" : `（同名的第 ${from.nth} 个）`}`;
  const own = presentation.pkg.related(layout.part, REL.slideMaster)[0]!;
  const showsMaster =
    presentation.pkg.xml(layout.part).documentElement!.getAttribute("showMasterSp") !== "0";
  const swap = mapped ? swapOn(presentation, layout.part) : null,
    on = mapped ? layout.part : own,
    first = own === firstMaster(presentation);
  const read = readPart(presentation, layout.part, where, theme, on);
  const out = piece(read, layout.name, first && showsMaster, from);
  if (swap && Object.keys(swap.map).length) out.colorMap = swap.map;
  if (swap?.lost.length)
    out.warnings.push(
      `${where}把主题色 ${swap.lost.map(name => `#${name}`).join("、")} 换成了母版没有的颜色，稿子里写不出来。在这个版式和用它的页上，自己加的块别用${swap.lost.length > 1 ? "这几个颜色" : "这个颜色"}：网页和 PPTX 会不一样`,
    );
  if (first && !swap) return out;
  const parent = readPart(
    presentation,
    own,
    first ? "模板母版" : `${where}所在的另一个母版`,
    theme,
    on,
  );
  if (first) {
    const usual = readPart(presentation, own, "模板母版", theme),
      fixed = showsMaster ? fixedNames(presentation, own, usual, parent) : [];
    out.repainted = read.bg === null && read.bgImage === null && parent.bg !== usual.bg;
    if (out.repainted) out.bg = parent.bg;
    if (fixed.length)
      out.warnings.push(
        `${where}把主题色换了用法（多半是深浅对调）。母版上的${fixed.map(name => `「${name}」`).join("、")}是定死的颜色，在这个版式上不跟着换`,
      );
    return out;
  }
  out.repainted = swap !== null;
  const ground = read.bg !== null || read.bgImage !== null ? read : parent;
  out.bg = ground.bg;
  out.bgImage = ground.bgImage;
  if (ground === parent && parent.bgImage !== null)
    out.images.set(parent.bgImage, parent.images.get(parent.bgImage)!);
  if (!showsMaster) return out;
  out.blocks = [...(parent.blocks as Raw[]).filter(b => b.keep === undefined), ...out.blocks];
  out.warnings = [
    ...parent.warnings,
    ...parent.kept.map(k => `${where}所在的另一个母版上的「${k.name}」是${k.why}，没搬`),
    ...out.warnings,
  ];
  for (const [key, image] of parent.images) out.images.set(key, image);
  return out;
}

export function readLayers(
  presentation: Presentation,
  langs: readonly string[],
): { theme: Theme; master: Piece; layouts: Piece[] } {
  const theme = themeOf(presentation, langs);
  return {
    theme,
    master: piece(readPart(presentation, firstMaster(presentation), "模板母版", theme), null, true),
    layouts: listed(presentation).map(([layout, from]) =>
      layoutPiece(presentation, layout, from, theme),
    ),
  };
}

export function untouched(deck: Deck, template: string): string[] {
  const { presentation } = openTemplate(template, converting(deck.root, deck.converted));
  const theme = themeOf(presentation, deck.langs);
  const slots = new Map(
    listed(presentation)
      .filter(([layout]) =>
        topShapes(presentation.pkg.xml(layout.part).documentElement!).every(
          shape => nonVisual(shape).hidden,
        ),
      )
      .map(([layout, from]) => [
        refKey(from),
        [true, ...(swapOn(presentation, layout.part) ? [false] : [])]
          .map(mapped => layoutPiece(presentation, layout, from, theme, mapped))
          .filter(p => !p.repainted),
      ]),
  );
  const bare = (blocks: readonly Raw[]) => blocks.map(b => without(b, "id"));
  const same = (layer: Layer, p: Piece) =>
    isDeepStrictEqual(
      [
        layer.colorMap,
        layer.bg,
        layer.bgImage,
        layer.master,
        ...deck.langs.map(l => bare(layer.blocks.get(l)!)),
      ],
      [p.colorMap, p.bg, p.bgImage, p.master, ...deck.langs.map(() => bare(p.blocks))],
    );
  const onDisk = (p: Piece) => [...p.images].every(([key, image]) => holds(deck.root, key, image));
  return [...deck.layouts].flatMap(([name, layer]) =>
    layer.from && slots.get(refKey(layer.from))?.some(p => same(layer, p) && onDisk(p))
      ? [name]
      : [],
  );
}

export function holds(root: string, key: string, { bytes }: LayerImage): boolean {
  try {
    return readFileSync(join(root, ...key.split("/"))).equals(Buffer.from(bytes));
  } catch {
    return false;
  }
}
