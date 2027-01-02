import type { Element } from "@xmldom/xmldom";
import type { MetafileKind } from "./image-file.ts";
import { EMU_PER_PT, find } from "./oxml.ts";
import { type PartName, REL } from "./package.ts";
import { firstMaster, type Presentation } from "./presentation.ts";
import type { Block, Json } from "./schema.ts";
import { nonVisual } from "./shape-tree.ts";
import { colorsIn, type SchemeColor, swapIn, type Theme, type Typefaces } from "./theme.ts";

export type LayerImage = Readonly<{
  type: string;
  bytes: Uint8Array;
  original?: Readonly<{ kind: MetafileKind; bytes: Uint8Array }>;
}>;
export type Kept = Readonly<{ id: number; name: string; why: string }>;
export type Slot = Readonly<{ bbox: readonly number[] | null; size: number | null }>;
export type Frame = Readonly<{ sx: number; sy: number; dx: number; dy: number }>;
export type Fill =
  | Readonly<{ kind: "paint"; paint: string }>
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "group" }>
  | Readonly<{ kind: "image"; blip: Element }>
  | Readonly<{ kind: "unsupported"; what: string }>;
export type Draft = { [key: string]: Json };
export type PageMode = Readonly<{
  read: ShapeReader;
  imageDir: string;
  minor: Typefaces | undefined;
}>;
export type Reader = Readonly<{
  presentation: Presentation;
  theme: Theme;
  format: Element | undefined;
  slots: Element | undefined;
  clrMap: Element | undefined;
  unnamed: readonly SchemeColor[];
  local: boolean;
  textStyles: readonly (Element | undefined)[];
  images: Map<string, LayerImage>;
  kept: Kept[];
  numbers: Slot[];
  warnings: string[];
  lost: Map<string, Set<string>>;
  page: PageMode | null;
}>;
export type Scope = Readonly<{
  part: PartName;
  where: string;
  frame: Frame;
  groupFill: Fill | undefined;
}>;
export type ShapeReader = (element: Element, scope: Scope, reader: Reader) => Block[];

export const ROOT: Frame = { sx: 1 / EMU_PER_PT, sy: 1 / EMU_PER_PT, dx: 0, dy: 0 };
export const number = (element: Element | undefined, name: string, fallback = 0) => {
  const value = element?.getAttribute(name);
  return value ? Number(value) : fallback;
};
export const yes = (element: Element | undefined, name: string) =>
  ["1", "true"].includes(element?.getAttribute(name) ?? "");
export const round = (value: number) => Math.round(value * 10000) / 10000;

export class Unreadable extends Error {}

export function readerOf(
  presentation: Presentation,
  master: PartName,
  theme: Theme,
  page: PageMode | null,
): Reader {
  const pkg = presentation.pkg;
  const masterRoot = pkg.xml(master).documentElement!;
  const themePart = pkg.related(master, REL.theme)[0];
  const themeElements = themePart && find(pkg.xml(themePart).documentElement!, "a:themeElements");
  const styles = find(masterRoot, "p:txStyles");
  return {
    presentation,
    theme,
    format: themeElements && find(themeElements, "a:fmtScheme"),
    slots: themeElements && find(themeElements, "a:clrScheme"),
    clrMap: find(masterRoot, "p:clrMap"),
    unnamed: [],
    local: master !== firstMaster(presentation),
    textStyles: [
      styles && find(styles, "p:otherStyle"),
      find(presentation.root, "p:defaultTextStyle"),
    ],
    images: new Map(),
    kept: [],
    numbers: [],
    warnings: [],
    lost: new Map(),
    page,
  };
}

export function seenOn(reader: Reader, root: Element): Reader {
  const swap = swapIn(root, reader.clrMap);
  return swap
    ? {
        ...reader,
        clrMap: swap.slots,
        unnamed: swap.lost,
        theme: { ...reader.theme, colors: colorsIn(reader.slots, swap.slots) },
      }
    : reader;
}

export function lose(reader: Reader, where: string, items: readonly string[]): void {
  if (items.length) reader.lost.set(where, new Set([...(reader.lost.get(where) ?? []), ...items]));
}

export function notes({ warnings, lost }: Reader): string[] {
  return [
    ...warnings,
    ...[...lost].map(([where, items]) => `${where}的${[...items].join("、")}没搬`),
  ];
}

export function label(element: Element, scope: Scope): string {
  const { name } = nonVisual(element);
  return name ? `${scope.where}里的「${name}」` : `${scope.where}里的一个形状`;
}

export function warnOnce(reader: Reader, message: string): void {
  if (!reader.warnings.includes(message)) reader.warnings.push(message);
}
