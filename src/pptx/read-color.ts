import type { Element } from "@xmldom/xmldom";
import { PATH_KINDS } from "./color.ts";
import { elements, find, findAll, inverted, type Tag } from "./oxml.ts";
import { SCHEME_COLORS, type SchemeColor, slotOf } from "./theme.ts";
import type { ColorChange } from "./unread.ts";
import { number, type Reader, round } from "./reader.ts";

type Rgb = readonly [r: number, g: number, b: number];
export type Tone = Readonly<{ name: SchemeColor | null; rgb: Rgb; alpha: number }>;

const RESAMPLE_LIMIT = 20;
const PRESET_SHADES: Readonly<Record<string, string>> = { dk: "dark", lt: "light", med: "medium" };
const PATH_NAMES = inverted(PATH_KINDS);
const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function firstTone(fill: Element, reader: Reader): Tone | null {
  if (fill.localName === "solidFill") return toneIn(fill, reader, undefined);
  const list = find(fill, "a:gsLst");
  const first = list && findAll(list, "a:gs")[0];
  return first ? toneIn(first, reader, undefined) : null;
}

export function gradient(
  element: Element,
  reader: Reader,
  placeholder: Tone | null | undefined,
): string | null {
  const list = find(element, "a:gsLst");
  const stops = (list ? findAll(list, "a:gs") : [])
    .flatMap(stop => {
      const tone = toneIn(stop, reader, placeholder);
      return tone ? [{ at: number(stop, "pos") / 100000, tone }] : [];
    })
    .sort((a, b) => a.at - b.at);
  if (!stops.length) return null;
  if (stops.length === 1) return colorText(stops[0]!.tone);
  const path = find(element, "a:path");
  const linear = find(element, "a:lin");
  const focus = path && find(path, "a:fillToRect");
  const spec = path
    ? `${PATH_NAMES[path.getAttribute("path") ?? ""] ?? "c"}${focus ? round(number(focus, "l") / 1000) : 50},${focus ? round(number(focus, "t") / 1000) : 50}`
    : `${round(number(linear, "ang") / 60000)}`;
  return `${evenly(stops, reader).map(colorText).join(",")}@${spec}`;
}

function evenly(stops: readonly Readonly<{ at: number; tone: Tone }>[], reader: Reader): Tone[] {
  const last = stops.length - 1;
  if (stops.every((stop, index) => Math.abs(stop.at - index / last) < 0.005))
    return stops.map(stop => stop.tone);
  const steps = Math.min(
    RESAMPLE_LIMIT,
    1000 / stops.reduce((divisor, stop) => gcd(divisor, Math.round(stop.at * 1000)), 1000),
  );
  return Array.from({ length: steps + 1 }, (_, index) => {
    const at = index / steps;
    const after = stops.findIndex(stop => stop.at >= at - 1e-9);
    if (after <= 0) return stops[after < 0 ? last : 0]!.tone;
    const [a, b] = [stops[after - 1]!, stops[after]!];
    if (Math.abs(b.at - at) < 1e-9) return b.tone;
    const t = (at - a.at) / (b.at - a.at);
    const [from, to] = [resolved(a.tone, reader), resolved(b.tone, reader)];
    const mix = (start: number, end: number) => start + (end - start) * t;
    return {
      name: null,
      rgb: [mix(from[0], to[0]), mix(from[1], to[1]), mix(from[2], to[2])],
      alpha: mix(a.tone.alpha, b.tone.alpha),
    };
  });
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

function resolved(tone: Tone, reader: Reader): Rgb {
  return tone.name ? rgbOf(reader.theme.colors[tone.name] ?? hex(tone.rgb)) : tone.rgb;
}

function rgbOf(text: string): Rgb {
  const channel = (at: number) => parseInt(text.slice(at, at + 2), 16) / 255;
  return [channel(0), channel(2), channel(4)];
}

function eachChannel([r, g, b]: Rgb, change: (channel: number) => number): Rgb {
  return [change(r), change(g), change(b)];
}

function hex(rgb: Rgb): string {
  return rgb
    .map(channel =>
      Math.round(clamp(channel) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

export function colorText(tone: Tone): string {
  const alpha = Math.round(clamp(tone.alpha) * 255);
  return `#${alpha < 255 ? alpha.toString(16).padStart(2, "0").toUpperCase() : ""}${tone.name ?? hex(tone.rgb)}`;
}

const BASES: Readonly<
  Record<
    string,
    (element: Element, reader: Reader, placeholder: Tone | null | undefined) => Tone | null
  >
> = {
  srgbClr: element => plain(element.getAttribute("val") ?? "000000"),
  sysClr: element =>
    plain(
      element.getAttribute("lastClr") ??
        (element.getAttribute("val") === "window" ? "FFFFFF" : "000000"),
    ),
  prstClr: element => {
    const value = Bun.color(
      (element.getAttribute("val") ?? "")
        .replace(/^(dk|lt|med)(?=[A-Z])/, short => PRESET_SHADES[short]!)
        .toLowerCase(),
      "HEX",
    );
    return value ? plain(value.slice(1)) : null;
  },
  scrgbClr: element => ({
    name: null,
    rgb: eachChannel([number(element, "r"), number(element, "g"), number(element, "b")], channel =>
      fromLinear(channel / 100000),
    ),
    alpha: 1,
  }),
  hslClr: element => ({
    name: null,
    rgb: fromHsl([
      number(element, "hue") / 60000 / 360,
      number(element, "sat") / 100000,
      number(element, "lum") / 100000,
    ]),
    alpha: 1,
  }),
  schemeClr: (element, reader, placeholder) =>
    scheme(element.getAttribute("val") ?? "", reader, placeholder),
};

function plain(text: string): Tone {
  return { name: null, rgb: rgbOf(/^[0-9A-Fa-f]{6}$/.test(text) ? text : "000000"), alpha: 1 };
}

export function scheme(
  value: string,
  reader: Reader,
  placeholder: Tone | null | undefined,
): Tone | null {
  if (value === "phClr") return placeholder ?? null;
  const named = (SCHEME_COLORS as readonly string[]).includes(value)
    ? (value as SchemeColor)
    : (["bg1", "tx1", "bg2", "tx2"] as const).find(name => slotOf(reader.clrMap, name) === value);
  if (named && !reader.local && !reader.unnamed.includes(named))
    return { name: named, rgb: rgbOf(reader.theme.colors[named] ?? "000000"), alpha: 1 };
  const slot =
    reader.slots && find(reader.slots, `a:${named ? slotOf(reader.clrMap, named) : value}` as Tag);
  const tone = slot && toneIn(slot, reader, undefined);
  return tone ? { ...tone, name: null } : null;
}

export function toneIn(
  parent: Element,
  reader: Reader,
  placeholder: Tone | null | undefined,
): Tone | null {
  const color = elements(parent).find(child => BASES[child.localName ?? ""]);
  if (!color) return null;
  const base = BASES[color.localName ?? ""]!(color, reader, placeholder);
  return base && elements(color).reduce((tone, change) => transform(tone, change, reader), base);
}

type Hsl = readonly [h: number, s: number, l: number];

const TRANSFORMS: Readonly<Record<ColorChange, (tone: Tone, value: number) => Tone>> = {
  alpha: (tone, value) => ({ ...tone, alpha: clamp(value) }),
  alphaMod: (tone, value) => ({ ...tone, alpha: clamp(tone.alpha * value) }),
  alphaOff: (tone, value) => ({ ...tone, alpha: clamp(tone.alpha + value) }),
  lumMod: (tone, value) => hsl(tone, ([h, s, l]) => [h, s, l * value]),
  lumOff: (tone, value) => hsl(tone, ([h, s, l]) => [h, s, l + value]),
  satMod: (tone, value) => hsl(tone, ([h, s, l]) => [h, s * value, l]),
  satOff: (tone, value) => hsl(tone, ([h, s, l]) => [h, s + value, l]),
  hueMod: (tone, value) => hsl(tone, ([h, s, l]) => [h * value, s, l]),
  hueOff: (tone, value) => hsl(tone, ([h, s, l]) => [h + (value * 100000) / 60000 / 360, s, l]),
  shade: (tone, value) => ({
    name: null,
    alpha: tone.alpha,
    rgb: eachChannel(tone.rgb, channel => fromLinear(toLinear(channel) * value)),
  }),
  tint: (tone, value) => ({
    name: null,
    alpha: tone.alpha,
    rgb: eachChannel(tone.rgb, channel => fromLinear(1 - (1 - toLinear(channel)) * value)),
  }),
  inv: tone => ({
    name: null,
    alpha: tone.alpha,
    rgb: eachChannel(tone.rgb, channel => 1 - channel),
  }),
  gray: tone => {
    const luma = 0.299 * tone.rgb[0] + 0.587 * tone.rgb[1] + 0.114 * tone.rgb[2];
    return { name: null, alpha: tone.alpha, rgb: [luma, luma, luma] };
  },
  comp: tone => hsl(tone, ([h, s, l]) => [h + 0.5, s, l]),
};

function transform(tone: Tone, change: Element, reader: Reader): Tone {
  const apply = TRANSFORMS[change.localName as ColorChange];
  if (!apply) return tone;
  const base =
    tone.name &&
    change.localName !== "alpha" &&
    change.localName !== "alphaMod" &&
    change.localName !== "alphaOff"
      ? { ...tone, rgb: resolved(tone, reader) }
      : tone;
  return apply(base, number(change, "val") / 100000);
}

function hsl(tone: Tone, change: (value: Hsl) => readonly [number, number, number]): Tone {
  const [h, s, l] = change(toHsl(tone.rgb));
  return { name: null, alpha: tone.alpha, rgb: fromHsl([((h % 1) + 1) % 1, clamp(s), clamp(l)]) };
}

function toHsl([r, g, b]: Rgb): Hsl {
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (high + low) / 2;
  if (high === low) return [0, 0, l];
  const d = high - low;
  const s = l > 0.5 ? d / (2 - high - low) : d / (high + low);
  const h =
    high === r ? (g - b) / d + (g < b ? 6 : 0) : high === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function fromHsl([h, s, l]: Hsl): Rgb {
  if (!s) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = ((t % 1) + 1) % 1;
    return u < 1 / 6
      ? p + (q - p) * 6 * u
      : u < 1 / 2
        ? q
        : u < 2 / 3
          ? p + (q - p) * (2 / 3 - u) * 6
          : p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function fromLinear(channel: number): number {
  const value = clamp(channel);
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}
