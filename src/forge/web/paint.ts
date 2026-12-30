import {
  type Color,
  type Gradient,
  isGradient,
  isScheme,
  type Paint,
  rgbOf,
} from "../../pptx/color.ts";
import { mod } from "../../python.ts";
import type { SchemeRgb } from "../../pptx/theme.ts";

export const SCALE = 2;
const GRADIENT_STEPS = 16;

export function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

export function px(pt: number): string {
  return `${num(pt * SCALE)}px`;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export const fileMark = (key: string, path: string): string => `data-${key}="${escapeHtml(path)}"`;

export function colorCss(color: Color, opacity = 1): string {
  const alpha = Math.max(0, Math.min(1, color.alpha * opacity));
  if (isScheme(color))
    return alpha >= 1
      ? `var(--${color.scheme})`
      : `color-mix(in srgb, var(--${color.scheme}) ${num(alpha * 100)}%, transparent)`;
  if (alpha >= 1) return `#${color.rgb}`;
  const [r, g, b] = channels(color.rgb);
  return `rgba(${r},${g},${b},${num(alpha)})`;
}

export function gradientCss(gradient: Gradient, scheme: SchemeRgb, opacity = 1): string {
  const stops = gradientStops(gradient, scheme, opacity)
    .map(
      ([offset, color, alpha]) => `${alpha < 1 ? rgba(color, alpha) : color} ${num(offset * 100)}%`,
    )
    .join(", ");
  if (gradient.kind === "linear")
    return `linear-gradient(${num(mod(gradient.angle + 90, 360))}deg, ${stops})`;
  const [cx, cy] = gradient.center;
  const shape = gradient.kind === "circle" ? "circle" : "ellipse";
  return `radial-gradient(${shape} farthest-corner at ${num(cx)}% ${num(cy)}%, ${stops})`;
}

export type Rect = readonly [x: number, y: number, width: number, height: number];

export function gradientSvg(
  id: string,
  gradient: Gradient,
  [x, y, width, height]: Rect,
  scheme: SchemeRgb,
  opacity = 1,
): string {
  const stops = gradientStops(gradient, scheme, opacity)
    .map(
      ([offset, color, alpha]) =>
        `<stop offset="${num(offset)}" stop-color="${color}"${alpha < 1 ? ` stop-opacity="${num(alpha)}"` : ""}/>`,
    )
    .join("");
  if (gradient.kind === "linear") {
    const angle = (gradient.angle * Math.PI) / 180;
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
    const [cx, cy] = [x + width / 2, y + height / 2];
    return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(cx - dx * half)}" y1="${num(cy - dy * half)}" x2="${num(cx + dx * half)}" y2="${num(cy + dy * half)}">${stops}</linearGradient>`;
  }
  const [left, top] = [(gradient.center[0] / 100) * width, (gradient.center[1] / 100) * height];
  const radius = Math.max(
    Math.hypot(left, top),
    Math.hypot(width - left, top),
    Math.hypot(left, height - top),
    Math.hypot(width - left, height - top),
  );
  return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${num(x + left)}" cy="${num(y + top)}" r="${num(radius)}">${stops}</radialGradient>`;
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = channels(hex.slice(1));
  return `rgba(${r},${g},${b},${num(alpha)})`;
}

export function paintCss(paint: Paint, scheme: SchemeRgb, opacity = 1): string {
  return isGradient(paint) ? gradientCss(paint, scheme, opacity) : colorCss(paint, opacity);
}

function channels(rgb: string): [number, number, number] {
  return [0, 2, 4].map(at => parseInt(rgb.slice(at, at + 2), 16)) as [number, number, number];
}

type Hsv = readonly [hue: number, saturation: number, value: number];

function hsv([r, g, b]: readonly number[]): Hsv {
  const [red, green, blue] = [r! / 255, g! / 255, b! / 255];
  const high = Math.max(red, green, blue);
  const spread = high - Math.min(red, green, blue);
  if (spread === 0) return [Number.NaN, 0, high];
  const hue =
    high === red
      ? ((green - blue) / spread) % 6
      : high === green
        ? (blue - red) / spread + 2
        : (red - green) / spread + 4;
  return [mod(hue * 60, 360), spread / high, high];
}

function rgb([hue, saturation, value]: Hsv): string {
  const chroma = value * saturation;
  const sector = (Number.isNaN(hue) ? 0 : hue) / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const table: readonly (readonly [number, number, number])[] = [
    [chroma, second, 0],
    [second, chroma, 0],
    [0, chroma, second],
    [0, second, chroma],
    [second, 0, chroma],
    [chroma, 0, second],
  ];
  const [r, g, b] = table[Math.min(Math.floor(sector), 5)]!;
  const offset = value - chroma;
  return [r, g, b]
    .map(part =>
      Math.round((part + offset) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

function mix(a: Hsv, b: Hsv, t: number): Hsv {
  const [from, to] = [Number.isNaN(a[0]) ? b[0] : a[0], Number.isNaN(b[0]) ? a[0] : b[0]];
  const turn = mod(to - from + 180, 360) - 180;
  return [mod(from + turn * t, 360), a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function gradientStops(
  gradient: Gradient,
  scheme: SchemeRgb,
  opacity = 1,
): readonly (readonly [offset: number, color: string, alpha: number])[] {
  const stops = gradient.stops.map(stop => ({
    hsv: hsv(channels(rgbOf(stop, scheme))),
    alpha: stop.alpha * opacity,
  }));
  const last = stops.length - 1;
  return Array.from({ length: GRADIENT_STEPS * last + 1 }, (_, index) => {
    const at = index / GRADIENT_STEPS;
    const from = Math.min(Math.floor(at), last - 1);
    const t = at - from;
    const [a, b] = [stops[from]!, stops[from + 1]!];
    return [at / last, `#${rgb(mix(a.hsv, b.hsv, t))}`, a.alpha + (b.alpha - a.alpha) * t] as const;
  });
}
