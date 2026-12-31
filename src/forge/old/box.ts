import type { Rect } from "./seen.ts";

export const SLIDE: Rect = [0, 0, 1920, 1080];

export const union = (rects: readonly Rect[]): Rect => {
  const x = Math.min(...rects.map(r => r[0])),
    y = Math.min(...rects.map(r => r[1]));
  return [
    x,
    y,
    Math.max(...rects.map(r => r[0] + r[2])) - x,
    Math.max(...rects.map(r => r[1] + r[3])) - y,
  ];
};

export const meets = (a: Rect, b: Rect, by = 0): boolean =>
  Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) > by &&
  Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) > by;

export const within = (a: Rect, b: Rect): Rect => {
  const x = Math.max(a[0], b[0]),
    y = Math.max(a[1], b[1]);
  return [
    x,
    y,
    Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - x),
    Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - y),
  ];
};

export const outward = ([x, y, w, h]: Rect): Rect => {
  const [left, top] = [Math.floor(x + 0.01), Math.floor(y + 0.01)];
  return [left, top, Math.ceil(x + w - 0.01) - left, Math.ceil(y + h - 0.01) - top];
};

export const grown = ([x, y, w, h]: Rect, by: number): Rect => [
  x - by,
  y - by,
  w + by * 2,
  h + by * 2,
];
