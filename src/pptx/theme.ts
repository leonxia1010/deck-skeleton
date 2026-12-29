import type { Element } from "@xmldom/xmldom";
import { elements, find, findAll, removeChildren, sub, type Tag } from "./oxml.ts";
import { NS, Package, type PartName, REL } from "./package.ts";

export const SCHEME_COLORS = [
  "tx1",
  "bg1",
  "tx2",
  "bg2",
  "accent1",
  "accent2",
  "accent3",
  "accent4",
  "accent5",
  "accent6",
  "hlink",
  "folHlink",
] as const;
export const THEME_FONTS = ["major", "minor"] as const;
export const FACES = ["latin", "ea"] as const;
export type SchemeColor = (typeof SCHEME_COLORS)[number];
export type ThemeFont = (typeof THEME_FONTS)[number];
export type Face = (typeof FACES)[number];
export type SchemeRgb = Readonly<Partial<Record<SchemeColor, string>>>;
export type ColorMap = Readonly<Partial<Record<SchemeColor, SchemeColor>>>;
export type Typefaces = Readonly<Partial<Record<Face, string>>>;
export type Theme = Readonly<{
  colors: SchemeRgb;
  fonts: Readonly<Partial<Record<ThemeFont, Typefaces>>>;
}>;

const STANDARD_SLOT: Readonly<Partial<Record<SchemeColor, string>>> = {
  tx1: "dk1",
  bg1: "lt1",
  tx2: "dk2",
  bg2: "lt2",
};
const COLOR_CHOICES: readonly Tag[] = [
  "a:scrgbClr",
  "a:srgbClr",
  "a:hslClr",
  "a:sysClr",
  "a:schemeClr",
  "a:prstClr",
];
const FONT_TAG: Readonly<Record<ThemeFont, Tag>> = { major: "a:majorFont", minor: "a:minorFont" };
const FACE_TAG: Readonly<Record<Face, Tag>> = { latin: "a:latin", ea: "a:ea" };

export class ThemeError extends Error {
  override name = "ThemeError";
}

export type Swap = Readonly<{ slots: Element; map: ColorMap; lost: readonly SchemeColor[] }>;

export const slotOf = (map: Element | undefined, name: SchemeColor): string =>
  map?.getAttribute(name) || STANDARD_SLOT[name] || name;

export function swapIn(root: Element, usual: Element | undefined): Swap | null {
  const override = find(root, "p:clrMapOvr"),
    slots = override && find(override, "a:overrideClrMapping");
  const changed = slots
    ? SCHEME_COLORS.filter(name => slotOf(slots, name) !== slotOf(usual, name))
    : [];
  if (!slots || !changed.length) return null;
  const shown = changed.map(
    name =>
      [name, SCHEME_COLORS.find(other => slotOf(usual, other) === slotOf(slots, name))] as const,
  );
  return {
    slots,
    map: Object.fromEntries(shown.filter(([, other]) => other)),
    lost: shown.flatMap(([name, other]) => (other ? [] : [name])),
  };
}

export function seenThrough(colors: SchemeRgb, map: ColorMap | null | undefined): SchemeRgb {
  return map
    ? {
        ...colors,
        ...Object.fromEntries(Object.entries(map).map(([name, other]) => [name, colors[other]])),
      }
    : colors;
}

type Master = Readonly<{
  part: PartName;
  slot: (name: SchemeColor) => Element | undefined;
  font: (name: ThemeFont) => Element | undefined;
}>;

function masters(pkg: Package, main: PartName): Master[] {
  const list = find(pkg.xml(main).documentElement!, "p:sldMasterIdLst");
  const ids = list ? findAll(list, "p:sldMasterId") : [];
  if (!ids.length) throw new ThemeError("no slide master");
  return ids.map(id => {
    const master = pkg.rel(main, id.getAttributeNS(NS.r, "id") ?? "").target as PartName;
    const themePart = pkg.related(master, REL.theme)[0];
    const elementsOfTheme =
      themePart && find(pkg.xml(themePart).documentElement!, "a:themeElements");
    if (!elementsOfTheme) throw new ThemeError("the slide master has no theme");
    const map = find(pkg.xml(master).documentElement!, "p:clrMap");
    const colors = find(elementsOfTheme, "a:clrScheme");
    const fonts = find(elementsOfTheme, "a:fontScheme");
    return {
      part: master,
      slot: name => colors && find(colors, `a:${slotOf(map, name)}`),
      font: name => fonts && find(fonts, FONT_TAG[name]),
    };
  });
}

function masterIn(pkg: Package, main: PartName, part: PartName | undefined): Master {
  const all = masters(pkg, main);
  return all.find(master => master.part === part) ?? all[0]!;
}

function rgbIn(slot: Element): string | undefined {
  const color = elements(slot)[0];
  const value =
    color?.localName === "srgbClr"
      ? color.getAttribute("val")
      : color?.localName === "sysClr"
        ? color.getAttribute("lastClr")
        : null;
  return value && /^[0-9A-Fa-f]{6}$/.test(value) ? value.toUpperCase() : undefined;
}

function colorsBy(slot: (name: SchemeColor) => Element | undefined): SchemeRgb {
  return Object.fromEntries(
    SCHEME_COLORS.flatMap(name => {
      const element = slot(name),
        rgb = element && rgbIn(element);
      return rgb ? [[name, rgb]] : [];
    }),
  );
}

export function colorsIn(scheme: Element | undefined, map: Element): SchemeRgb {
  return colorsBy(name => scheme && find(scheme, `a:${slotOf(map, name)}`));
}

export function readTheme(pkg: Package, main: PartName, master?: PartName): Theme {
  const { slot, font } = masterIn(pkg, main, master);
  const colors = colorsBy(slot);
  const fonts: Partial<Record<ThemeFont, Typefaces>> = {};
  for (const name of THEME_FONTS) {
    const element = font(name);
    const faces = FACES.flatMap(face => {
      const typeface = element && find(element, FACE_TAG[face])?.getAttribute("typeface");
      return typeface ? [[face, typeface] as const] : [];
    });
    if (faces.length) fonts[name] = Object.fromEntries(faces);
  }
  return { colors, fonts };
}

export function scriptFace(
  pkg: Package,
  main: PartName,
  name: ThemeFont,
  script: string,
  master?: PartName,
): string | undefined {
  const element = masterIn(pkg, main, master).font(name);
  return (
    (element &&
      findAll(element, "a:font")
        .find(font => font.getAttribute("script") === script)
        ?.getAttribute("typeface")) ||
    undefined
  );
}

const EAST_ASIAN_SCRIPTS = new Set(["Hans", "Hant", "Jpan", "Hang"]);

export function writeEastAsian(pkg: Package, main: PartName, theme: Theme): void {
  for (const { font } of masters(pkg, main)) {
    for (const name of THEME_FONTS) {
      const ea = theme.fonts[name]?.ea;
      const element = font(name);
      if (!ea || !element) continue;
      for (const entry of findAll(element, "a:font"))
        if (EAST_ASIAN_SCRIPTS.has(entry.getAttribute("script") ?? ""))
          entry.setAttribute("typeface", ea);
    }
  }
}

export function writeTheme(pkg: Package, main: PartName, theme: Theme): void {
  for (const { slot, font } of masters(pkg, main)) {
    for (const name of SCHEME_COLORS) {
      const rgb = theme.colors[name];
      const element = slot(name);
      if (rgb === undefined || !element) continue;
      removeChildren(element, COLOR_CHOICES);
      sub(element, "a:srgbClr", { val: rgb });
    }
    for (const name of THEME_FONTS) {
      const element = font(name);
      for (const face of FACES) {
        const typeface = theme.fonts[name]?.[face];
        if (typeface !== undefined && element)
          find(element, FACE_TAG[face])?.setAttribute("typeface", typeface);
      }
    }
  }
}

export function readThemeFile(bytes: Uint8Array): Theme {
  let pkg: Package;
  try {
    pkg = Package.open(bytes);
  } catch (error) {
    throw new ThemeError(error instanceof Error ? error.message : String(error));
  }
  const main = pkg.related("/", REL.officeDocument)[0];
  if (main === undefined) throw new ThemeError("no main document part");
  return readTheme(pkg, main);
}
