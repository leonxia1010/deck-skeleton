export type Box = readonly [left: number, top: number, width: number, height: number];
export type Size = readonly [width: number, height: number];

const TOUCH = 0.01;

export function turnedBox(
  [left, top, width, height]: Box,
  degrees = 0,
): [number, number, number, number] {
  const angle = (degrees * Math.PI) / 180,
    cos = Math.abs(Math.cos(angle)),
    sin = Math.abs(Math.sin(angle));
  const w = width * cos + height * sin,
    h = width * sin + height * cos;
  return [left + (width - w) / 2, top + (height - h) / 2, w, h];
}

export const NEVER_TURNED = ["table", "chart"] as const;
export const turnOf = (block: Readonly<Record<string, unknown>>): number =>
  (typeof block.rot === "number" || typeof block.rot === "boolean") &&
  !NEVER_TURNED.some(kind => Object.hasOwn(block, kind))
    ? Number(block.rot)
    : 0;

const awayOn = (at: number, side: number, page: number) => Math.max(at - page, -at - side);
const away = ([left, top, width, height]: Box, [w, h]: Size) =>
  [awayOn(left, width, w), awayOn(top, height, h)] as const;
const onEdge = (at: number, side: number, page: number) =>
  side <= TOUCH && awayOn(at, side, page) <= TOUCH;

export function offPage(box: Box, page: Size): boolean {
  return away(box, page).some(
    (gap, axis) => gap >= -TOUCH && !onEdge(box[axis]!, box[axis + 2]!, page[axis]!),
  );
}
export function tooFar(box: Box, page: Size): boolean {
  return away(box, page).some((gap, axis) => gap > page[axis]! + TOUCH);
}
export const TOO_FAR = "离页面太远了：上下左右各一页以内能放东西，往页面这边放一点";
