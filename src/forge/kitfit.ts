import { isRaw, type Json, type Raw } from "./deck.ts";
import { type Frame, reframe } from "./frame.ts";
import {
  type Blank,
  type Component,
  COMPONENTS,
  HEIGHT,
  type Look,
  PHOTO,
  type Sample,
  SAMPLES,
  type Text,
  TEXTS,
  WIDTH,
  type Wording,
} from "./kit.ts";

const LEAST = 8;
const SIZE = /^\d+(?:\.\d+)?pt$/i;
const SCALED = new Set(["space_after", "line_width", "bw_bottom"]);

const tokensOf = (st: Json | undefined): string[] =>
  typeof st === "string"
    ? st
        .split(",")
        .map(t => t.trim())
        .filter(Boolean)
    : [];
const isSize = (token: string) => SIZE.test(token);
const isColor = (token: string) => token.startsWith("#");
const stylesIn = (deck: Raw): Raw => (isRaw(deck.styles) ? deck.styles : {});
const langsIn = (deck: Raw) => deck.langs as string[];
const wordingIn = (lang: string): Wording => {
  const pick: Blank = (zh, en = zh) => (/^zh\b/i.test(lang) ? zh : en);
  return { say: pick, blank: pick };
};
const round = (n: number) => Math.round(n * 100) / 100;

function sizeAt(size: string, by: number): string {
  return `${by === 1 ? parseFloat(size) : Math.max(LEAST, Math.floor(parseFloat(size) * by * 2) / 2)}pt`;
}

function dressed(st: string, styles: Raw, by: number): string {
  const tokens = tokensOf(st),
    name = tokens.find(t => t.startsWith("@"))?.slice(1),
    base = tokensOf(TEXTS[name as Text]);
  const given = tokens.findLast(isSize),
    more = tokens.filter(t => !t.startsWith("@") && !isSize(t)),
    wanted = given ?? base.find(isSize),
    size = wanted === undefined ? [] : [sizeAt(wanted, by)];
  if (name === undefined) return [...size, ...more].join(", ");
  if (typeof styles[name] !== "string")
    return [
      ...size,
      ...base.filter(t => !isSize(t) && !more.includes(t) && !(isColor(t) && more.some(isColor))),
      ...more,
    ].join(", ");
  const follows =
    given === undefined && (by === 1 || tokensOf(styles[name]).findLast(isSize) === size[0]);
  return [`@${name}`, ...(follows ? [] : size), ...more].join(", ");
}

function resized(node: Json, styles: Raw, by: number): Json {
  if (Array.isArray(node)) return node.map(x => resized(x, styles, by));
  if (!isRaw(node)) return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, v]) => [
      key,
      key === "st"
        ? dressed(v as string, styles, by)
        : SCALED.has(key)
          ? round((v as number) * by)
          : resized(v, styles, by),
    ]),
  );
}

function unstretched(block: Raw, sx: number, sy: number): Raw {
  if (Array.isArray(block.group))
    return { ...block, group: (block.group as Raw[]).map(b => unstretched(b, sx, sy)) };
  const [x, y, w, h] = block.bbox as Frame;
  if ("circle" in block) {
    const side = Math.min(w, h);
    return { ...block, bbox: [round(x + (w - side) / 2), round(y + (h - side) / 2), side, side] };
  }
  if (!("image" in block)) return block;
  const ratio = w / sx / (h / sy),
    wide = Math.max(w, h * ratio),
    tall = wide / ratio;
  return {
    ...block,
    bbox: [round(x + (w - wide) / 2), round(y + (h - tall) / 2), round(wide), round(tall)],
    clip: { rect: "", bbox: [x, y, w, h] },
  };
}

function fitted(deck: Raw, blocks: Raw[]): Raw[] {
  const [width, height] = [deck.width as number, deck.height as number],
    [sx, sy] = [width / WIDTH, height / HEIGHT],
    by = Math.min(sx, sy);
  const sized = resized(blocks, stylesIn(deck), by) as Raw[];
  if (width === WIDTH && height === HEIGHT) return sized;
  const placed = sized.map(b => ({
    ...b,
    ...reframe(b, [0, 0, WIDTH, HEIGHT], [0, 0, width, height]),
  }));
  return sx === sy ? placed : placed.map(b => unstretched(b, sx, sy));
}

export function pageFrom(
  deck: Raw,
  { ground, blocks }: Sample,
  layout: string | null,
  photo = PHOTO.src,
): Raw {
  const own = layout === null ? ground : undefined;
  const side = (lang: string): Raw => ({
    blocks: fitted(deck, blocks({ ...wordingIn(lang), ground: own !== undefined, photo })),
  });
  return {
    ...(layout === null ? {} : { layout }),
    ...own,
    ...Object.fromEntries(langsIn(deck).map(lang => [lang, side(lang)])),
  };
}

export function piecesFrom(deck: Raw, { block }: Component): Record<string, Raw[]> {
  return Object.fromEntries(
    langsIn(deck).map(lang => [lang, fitted(deck, [block(wordingIn(lang))])]),
  );
}

export function blanksIn(lang: string): (left: Json) => boolean {
  const { say, blank } = wordingIn(lang),
    left = new Set<string>();
  const wording: Wording = {
    say,
    blank: (zh, en) => {
      const given = blank(zh, en);
      left.add(JSON.stringify(given));
      return given;
    },
  };
  for (const { blocks } of SAMPLES) blocks({ ...wording, ground: true, photo: PHOTO.src });
  for (const { block } of COMPONENTS) block(wording);
  return found => left.has(JSON.stringify(found));
}

export function dressedIn(
  deck: Raw,
  { colors, styles }: Look,
): { theme: { colors: Raw }; styles: Raw } {
  const inks = Object.entries(styles).flatMap(([name, ink]) => {
    const st = stylesIn(deck)[name];
    return typeof st === "string"
      ? [[name, [...tokensOf(st).filter(t => !isColor(t)), `#${ink}`].join(", ")]]
      : [];
  });
  return { theme: { colors: { ...colors } }, styles: Object.fromEntries(inks) };
}
