import { readFileSync } from "node:fs";
import type { LayerImage } from "../pptx/layer.ts";
import { append, elements, find } from "../pptx/oxml.ts";
import { NS, parseXml, REL } from "../pptx/package.ts";
import { DEFAULT_TEMPLATE, Presentation } from "../pptx/presentation.ts";
import { blankLayout } from "../pptx/template.ts";
import { type Picture, writePng } from "./png.ts";

export type Drawing = Readonly<{ bytes: Uint8Array; kind: "emf" | "wmf"; ratio: number }>;
type Pair = readonly [x: number, y: number];
type Rect = readonly [x: number, y: number, width: number, height: number];
type Step = readonly [type: number, flags: number, data: Uint8Array];

const PLACEABLE = 0x9ac6cdd7,
  PLACED_HEADER = 22,
  WMF_HEADER = 18;
const EMF_HEADER = 88,
  EMF_MARK = 0x464d4520,
  PLUS_MARK = 0x2b464d45;
const END = 14,
  COMMENT = 70;
const PLUS = {
  header: 0x4001,
  object: 0x4008,
  clear: 0x4009,
  image: 0x401a,
  points: 0x401b,
  container: 0x4027,
  world: 0x402a,
  plain: 0x402b,
  times: 0x402c,
  scaled: 0x402e,
  turned: 0x402f,
  page: 0x4030,
  unclipped: 0x4031,
  clip: 0x4032,
  clipPath: 0x4033,
  clipRegion: 0x4034,
} as const;
const DRAWS: readonly Pair[] = [
  [2, 8],
  [15, 15],
  [41, 47],
  [53, 56],
  [62, 64],
  [71, 74],
  [76, 81],
  [83, 92],
  [96, 97],
  [105, 105],
  [108, 108],
  [110, 110],
  [114, 114],
  [116, 116],
  [118, 118],
  [0x400a, 0x401c],
  [0x4036, 0x4037],
];
const IMAGE = 5,
  BITMAP = 1,
  RAW = 0,
  PREMULTIPLIED = 0x000e200b;
const PIXELS_AT = 28;
const MORE = 0x8000,
  WHOLE_NUMBERS = 0x4000,
  RELATIVE = 0x0800;
const MISMATCH: Pair = [0.6, 1.7];

const LONG = 2048,
  MARGIN = 8,
  SIDE = LONG + MARGIN * 2,
  EMU_PER_PIXEL = 4320;
export const PAIR_SIZE: Pair = [SIDE * 2, SIDE];

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const ints = (bytes: Uint8Array, at: number, count: number) =>
  Array.from({ length: count }, (_, k) => viewOf(bytes).getInt32(at + k * 4, true));
const floats = (bytes: Uint8Array, at: number, count: number) =>
  Array.from({ length: count }, (_, k) => viewOf(bytes).getFloat32(at + k * 4, true));
const shorts = (bytes: Uint8Array, at: number, count: number) =>
  Array.from({ length: count }, (_, k) => viewOf(bytes).getInt16(at + k * 2, true));

export function readMetafile(bytes: Uint8Array): Drawing | LayerImage | "empty" | "strange" {
  const view = viewOf(bytes);
  if (
    bytes.length >= EMF_HEADER &&
    view.getUint32(0, true) === 1 &&
    view.getUint32(40, true) === EMF_MARK
  ) {
    const head = view.getUint32(4, true);
    if (head + 8 <= bytes.length && view.getUint32(head, true) === END) return "empty";
    return (
      bitmapIn(bytes) ?? {
        bytes,
        kind: "emf",
        ratio: proportion(frameOf(bytes)) ?? proportion(boundsOf(bytes)) ?? 1,
      }
    );
  }
  const placed = bytes.length >= PLACED_HEADER && view.getUint32(0, true) === PLACEABLE,
    start = placed ? PLACED_HEADER : 0;
  if (
    bytes.length < start + WMF_HEADER ||
    ![1, 2].includes(view.getUint16(start, true)) ||
    view.getUint16(start + 2, true) !== WMF_HEADER / 2
  )
    return "strange";
  if (bytes.length >= start + WMF_HEADER + 6 && view.getUint16(start + WMF_HEADER + 4, true) === 0)
    return "empty";
  const [left, top, right, bottom] = placed
    ? (shorts(bytes, 6, 4) as [number, number, number, number])
    : [0, 0, 0, 0];
  return {
    bytes,
    kind: "wmf",
    ratio: proportion([Math.abs(right - left), Math.abs(bottom - top)]) ?? 1,
  };
}

const proportion = ([width, height]: Pair) => (width > 0 && height > 0 ? width / height : null);

function boundsOf(bytes: Uint8Array): Pair {
  const [left, top, right, bottom] = ints(bytes, 8, 4) as [number, number, number, number];
  return [right - left + 1, bottom - top + 1];
}

function frameOf(bytes: Uint8Array): Pair {
  const [left, top, right, bottom] = ints(bytes, 24, 4) as [number, number, number, number];
  return [right - left, bottom - top];
}

function* steps(bytes: Uint8Array): Generator<Step> {
  const view = viewOf(bytes);
  for (let at = 0; at + 8 <= bytes.length;) {
    const type = view.getUint32(at, true),
      size = view.getUint32(at + 4, true);
    if (size < 8 || at + size > bytes.length || type === END) return;
    if (type !== COMMENT) yield [type, 0, bytes.subarray(at + 8, at + size)];
    else if (size >= 16 && view.getUint32(at + 12, true) === PLUS_MARK)
      yield* plusSteps(
        bytes.subarray(at + 16, at + Math.min(size, 12 + view.getUint32(at + 8, true))),
      );
    at += size;
  }
}

function* plusSteps(bytes: Uint8Array): Generator<Step> {
  const view = viewOf(bytes);
  for (let at = 0; at + 12 <= bytes.length;) {
    const size = view.getUint32(at + 4, true),
      length = view.getUint32(at + 8, true);
    if (size < 12 + length || at + size > bytes.length) return;
    yield [
      view.getUint16(at, true),
      view.getUint16(at + 2, true),
      bytes.subarray(at + 12, at + 12 + length),
    ];
    at += size;
  }
}

function bitmapIn(bytes: Uint8Array): LayerImage | "empty" | null {
  try {
    const parts = onlyImage(bytes);
    return parts && pixelsOf(parts);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function onlyImage(bytes: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [];
  let whole = false,
    shown: Rect | null = null,
    source: Rect | null = null,
    clip: Rect | null = null,
    dpi = 96,
    page = 1,
    world: Pair = [1, 1];
  for (const [type, flags, data] of steps(bytes)) {
    if (type === PLUS.header) dpi = viewOf(data).getUint32(8, true);
    else if (type === PLUS.object && ((flags >> 8) & 0x7f) === IMAGE) {
      if (whole) return null;
      parts.push(flags & MORE ? data.subarray(4) : data);
      whole = !(flags & MORE);
    } else if (type === PLUS.image || type === PLUS.points) {
      const to = type === PLUS.image ? placedAt(flags, data) : cornersOf(flags, data);
      if (shown || !whole || !to) return null;
      if (
        clip &&
        !(
          clip[0] <= to[0] &&
          clip[1] <= to[1] &&
          clip[0] + clip[2] >= to[0] + to[2] &&
          clip[1] + clip[3] >= to[1] + to[3]
        )
      )
        return null;
      source = floats(data, 8, 4) as unknown as Rect;
      shown = [to[0], to[1], to[2] * world[0] * page, to[3] * world[1] * page];
    } else if (type === PLUS.page)
      page =
        floats(data, 0, 1)[0]! *
        ([1, 1, 1, dpi / 72, dpi, dpi / 300, dpi / 25.4][flags & 0xff] ?? NaN);
    else if (type === PLUS.plain) world = [1, 1];
    else if (type === PLUS.world || type === PLUS.times) {
      const [across, skew, lean, down] = floats(data, 0, 4) as [number, number, number, number];
      if (skew || lean) return null;
      world = type === PLUS.world ? [across, down] : [world[0] * across, world[1] * down];
    } else if (type === PLUS.scaled)
      world = [world[0] * floats(data, 0, 1)[0]!, world[1] * floats(data, 4, 1)[0]!];
    else if (type === PLUS.unclipped) clip = null;
    else if (type === PLUS.clip) clip = floats(data, 0, 4) as unknown as Rect;
    else if (type === PLUS.clear && viewOf(data).getUint8(3) === 0) continue;
    else if (
      (
        [PLUS.clear, PLUS.container, PLUS.turned, PLUS.clipPath, PLUS.clipRegion] as number[]
      ).includes(type) ||
      DRAWS.some(([from, to]) => type >= from && type <= to)
    )
      return null;
  }
  if (!shown || !source || !fills(shown, bytes)) return null;
  const image = Buffer.concat(parts),
    [width, height] = ints(image, 8, 2) as [number, number];
  return [0, 0, width, height].every((value, k) => Math.abs(source![k]! - value) <= 0.5)
    ? image
    : null;
}

function placedAt(flags: number, data: Uint8Array): Rect | null {
  const to = (flags & WHOLE_NUMBERS ? shorts : floats)(data, 24, 4) as unknown as Rect;
  return to[2] > 0 && to[3] > 0 ? to : null;
}

function cornersOf(flags: number, data: Uint8Array): Rect | null {
  if (flags & RELATIVE || viewOf(data).getUint32(24, true) !== 3) return null;
  const [x, y, right, level, under, bottom] = (flags & WHOLE_NUMBERS ? shorts : floats)(
    data,
    28,
    6,
  ) as [number, number, number, number, number, number];
  return level === y && under === x && right > x && bottom > y
    ? [x, y, right - x, bottom - y]
    : null;
}

function fills([, , width, height]: Rect, bytes: Uint8Array): boolean {
  const frame = frameOf(bytes),
    [across, down, wide, high] = ints(bytes, 72, 4) as [number, number, number, number];
  const [x, y] = [
    (width * wide * 100) / (frame[0] * across),
    (height * high * 100) / (frame[1] * down),
  ];
  return (
    [x, y].every(part => part >= MISMATCH[0] && part <= MISMATCH[1]) &&
    Math.abs(x - y) <= 0.05 + 2 / Math.min(width, height)
  );
}

function pixelsOf(image: Uint8Array): LayerImage | "empty" | null {
  const [type, width, height, stride, format, stored] = ints(image, 4, 6) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (
    type !== BITMAP ||
    stored !== RAW ||
    format !== PREMULTIPLIED ||
    width <= 0 ||
    height <= 0 ||
    stride < width * 4 ||
    image.length < PIXELS_AT + stride * height
  )
    return null;
  const rgba = new Uint8Array(width * height * 4);
  let seen = false;
  for (let y = 0, to = 0; y < height; y++)
    for (let from = PIXELS_AT + y * stride, x = 0; x < width; x++, from += 4, to += 4) {
      const alpha = image[from + 3]!;
      if (!alpha) continue;
      seen = true;
      for (let c = 0; c < 3; c++)
        rgba[to + c] = Math.min(255, Math.round((image[from + 2 - c]! * 255) / alpha));
      rgba[to + 3] = alpha;
    }
  return seen
    ? { type: "image/png", bytes: writePng({ width, height, rgba: bleed(rgba, width, height) }) }
    : "empty";
}

function bleed(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const count = width * height,
    line = new Int32Array(count),
    reached = new Uint8Array(count);
  let end = 0;
  for (let k = 0; k < count; k++) if (rgba[k * 4 + 3]) reached[(line[end++] = k)] = 1;
  const take = (to: number, from: number) => {
    if (reached[to]) return;
    reached[to] = 1;
    for (let c = 0; c < 3; c++) rgba[to * 4 + c] = rgba[from * 4 + c]!;
    line[end++] = to;
  };
  for (let next = 0; next < end; next++) {
    const from = line[next]!,
      x = from % width;
    if (x > 0) take(from - 1, from);
    if (x < width - 1) take(from + 1, from);
    if (from >= width) take(from - width, from);
    if (from < count - width) take(from + width, from);
  }
  return rgba;
}

function boxOf(ratio: number): Rect {
  const [width, height] = [LONG * Math.min(1, ratio), LONG / Math.max(1, ratio)].map(side =>
    Math.max(1, Math.round(side)),
  ) as [number, number];
  return [Math.floor((SIDE - width) / 2), Math.floor((SIDE - height) / 2), width, height];
}

export function pairOf({ bytes, kind, ratio }: Drawing): Uint8Array {
  const presentation = Presentation.open(readFileSync(DEFAULT_TEMPLATE), DEFAULT_TEMPLATE),
    { pkg } = presentation;
  presentation.setSlideSize(SIDE * 2 * EMU_PER_PIXEL, SIDE * EMU_PER_PIXEL);
  const { part, root } = presentation.addSlide(blankLayout(presentation)),
    media = `/ppt/media/picture.${kind}` as const;
  pkg.add(media, `image/x-${kind}`, bytes);
  const image = pkg.relate(part, REL.image, media),
    [left, top, width, height] = boxOf(ratio);
  const at = (rect: Rect) => {
    const [x, y, cx, cy] = rect.map(side => side * EMU_PER_PIXEL);
    return `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`;
  };
  const picture = (id: number, x: number) =>
    `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name=""/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${image}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${at([x, top, width, height])}</p:spPr></p:pic>`;
  const ground = (id: number, x: number, color: string) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name=""/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${at([x, 0, SIDE, SIDE])}<a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
  const tree = find(find(root, "p:cSld")!, "p:spTree")!;
  const shapes = parseXml(
    `<p:spTree xmlns:a="${NS.a}" xmlns:p="${NS.p}" xmlns:r="${NS.r}">${ground(2, 0, "FFFFFF")}${ground(3, SIDE, "000000")}${picture(4, left)}${picture(5, SIDE + left)}</p:spTree>`,
  );
  for (const shape of elements(shapes.documentElement!))
    append(tree, root.ownerDocument!.importNode(shape, true));
  return presentation.save();
}

export function fromPair({ width: across, rgb }: Picture, ratio: number): LayerImage | "empty" {
  const [left, top, width, height] = boxOf(ratio),
    rgba = new Uint8Array(width * height * 4);
  let seen = false;
  for (let y = 0, to = 0; y < height; y++)
    for (
      let x = 0, white = ((top + y) * across + left) * 3, black = white + SIDE * 3;
      x < width;
      x++, white += 3, black += 3, to += 4
    ) {
      const alpha =
        255 -
        Math.max(
          0,
          rgb[white]! - rgb[black]!,
          rgb[white + 1]! - rgb[black + 1]!,
          rgb[white + 2]! - rgb[black + 2]!,
        );
      if (!alpha) continue;
      seen = true;
      for (let c = 0; c < 3; c++)
        rgba[to + c] = Math.min(255, Math.round((rgb[black + c]! * 255) / alpha));
      rgba[to + 3] = alpha;
    }
  return seen
    ? { type: "image/png", bytes: writePng({ width, height, rgba: bleed(rgba, width, height) }) }
    : "empty";
}
