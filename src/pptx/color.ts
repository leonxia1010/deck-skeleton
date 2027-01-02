import type { Document, Element } from "@xmldom/xmldom";
import { make, sub } from "./oxml.ts";
import { mod, repr, roundInt, strip, toFloat, ValueError } from "../python.ts";
import { SCHEME_COLORS, type SchemeColor, type SchemeRgb } from "./theme.ts";

export type GradientKind = "linear" | "circle" | "rect" | "shape";
export type Rgb = Readonly<{ rgb: string; alpha: number }>;
export type Scheme = Readonly<{ scheme: SchemeColor; alpha: number }>;
export type Color = Rgb | Scheme;
export type Gradient = Readonly<{
  stops: readonly Color[];
  kind: GradientKind;
  angle: number;
  center: readonly [number, number];
}>;
export type Paint = Color | Gradient;

export class ColorError extends ValueError {
  override name = "ColorError";
}

const HEX = /^#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;
const SCHEME = new RegExp(`^#([0-9A-Fa-f]{2})?(${SCHEME_COLORS.join("|")})$`);
export const PATH_KINDS: Readonly<Record<string, GradientKind>> = {
  c: "circle",
  r: "rect",
  s: "shape",
};
const CENTER: readonly [number, number] = [50, 50];

export function isGradient(paint: Paint): paint is Gradient {
  return "stops" in paint;
}

export function isScheme(color: Color): color is Scheme {
  return "scheme" in color;
}

export function rgbOf(color: Color, scheme: SchemeRgb): string {
  return isScheme(color) ? (scheme[color.scheme] ?? "000000") : color.rgb;
}

export function parseColor(value: string): Color | null {
  const text = strip(value);
  if (text.toLowerCase() === "none") return null;
  const named = SCHEME.exec(text);
  if (named)
    return { scheme: named[2] as SchemeColor, alpha: named[1] ? parseInt(named[1], 16) / 255 : 1 };
  if (!HEX.test(text)) throw new ColorError(`invalid colour ${repr(value)}`);
  const digits = text.slice(1).toUpperCase();
  return digits.length === 8
    ? { rgb: digits.slice(2), alpha: parseInt(digits.slice(0, 2), 16) / 255 }
    : { rgb: digits, alpha: 1 };
}

export function parsePaint(value: string): Paint | null {
  const at = value.indexOf("@");
  const stopsText = at < 0 ? value : value.slice(0, at);
  const spec = at < 0 ? "" : value.slice(at + 1);
  const parts = stopsText
    .split(",")
    .map(strip)
    .filter(part => part);
  if (parts.length === 1 && !spec) return parseColor(parts[0]!);
  const stops = parts.map(gradientStop);
  if (stops.length < 2) throw new ColorError(`a gradient needs at least two stops: ${repr(value)}`);
  return gradient(stops, strip(spec), value);
}

function gradientStop(text: string): Color {
  const color = parseColor(text);
  if (color === null) throw new ColorError("`none` cannot be used as a gradient stop");
  return color;
}

function gradient(stops: readonly Color[], spec: string, source: string): Gradient {
  if (!spec) return { stops, kind: "linear", angle: 0, center: CENTER };
  const kind = PATH_KINDS[spec[0]!.toLowerCase()];
  try {
    if (kind === undefined) return { stops, kind: "linear", angle: toFloat(spec), center: CENTER };
    const numbers = spec.slice(1).split(",").map(toFloat);
    if (numbers.length !== 2) throw new ValueError("expected two numbers");
    return { stops, kind, angle: 0, center: [numbers[0]!, numbers[1]!] };
  } catch (error) {
    if (error instanceof ValueError)
      throw new ColorError(`invalid gradient direction in ${repr(source)}`);
    throw error;
  }
}

export function colorElement(doc: Document, color: Color, opacity = 1): Element {
  const element = isScheme(color)
    ? make(doc, "a:schemeClr", { val: color.scheme })
    : make(doc, "a:srgbClr", { val: color.rgb });
  const alpha = color.alpha * opacity;
  if (alpha < 1) sub(element, "a:alpha", { val: roundInt(Math.max(alpha, 0) * 100000) });
  return element;
}

export function fillElement(doc: Document, paint: Paint | null, opacity = 1): Element {
  if (paint === null) return make(doc, "a:noFill");
  if (!isGradient(paint)) {
    const solid = make(doc, "a:solidFill");
    solid.appendChild(colorElement(doc, paint, opacity));
    return solid;
  }
  const gradient = make(doc, "a:gradFill");
  const stopList = sub(gradient, "a:gsLst");
  const last = paint.stops.length - 1;
  paint.stops.forEach((stop, index) =>
    sub(stopList, "a:gs", { pos: roundInt((index / last) * 100000) }).appendChild(
      colorElement(doc, stop, opacity),
    ),
  );
  if (paint.kind === "linear") {
    sub(gradient, "a:lin", { ang: roundInt(mod(paint.angle, 360) * 60000), scaled: "0" });
    return gradient;
  }
  const [cx, cy] = paint.center;
  sub(sub(gradient, "a:path", { path: paint.kind }), "a:fillToRect", {
    l: roundInt(cx * 1000),
    t: roundInt(cy * 1000),
    r: roundInt((100 - cx) * 1000),
    b: roundInt((100 - cy) * 1000),
  });
  return gradient;
}
