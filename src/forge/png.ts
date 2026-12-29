import { constants, deflateSync, inflateSync } from "node:zlib";
import { zlibSync } from "fflate";

export type Picture = Readonly<{ width: number; height: number; rgb: Uint8Array }>;
export type Clear = Readonly<{ width: number; height: number; rgba: Uint8Array }>;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const TRUECOLOR = 2;
const PALETTE = 3;
const WITH_ALPHA = 6;
const FILTERS = [2, 1, 4, 0];

function paeth(left: number, up: number, corner: number): number {
  const guess = left + up - corner,
    a = Math.abs(guess - left),
    b = Math.abs(guess - up),
    c = Math.abs(guess - corner);
  return a <= b && a <= c ? left : b <= c ? up : corner;
}

const predicted = (filter: number, left: number, up: number, corner: number): number =>
  filter === 0
    ? 0
    : filter === 1
      ? left
      : filter === 2
        ? up
        : filter === 3
          ? (left + up) >> 1
          : paeth(left, up, corner);

function unfiltered(raw: Uint8Array, stride: number, height: number, step: number): Uint8Array {
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!,
      from = y * (stride + 1) + 1,
      to = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x < step ? 0 : out[to + x - step]!,
        up = y ? out[to + x - stride]! : 0,
        corner = x < step || !y ? 0 : out[to + x - stride - step]!;
      out[to + x] = raw[from + x]! + predicted(filter, left, up, corner);
    }
  }
  return out;
}

function filtered(raw: Uint8Array, values: Uint8Array, stride: number, step: number): void {
  const most = stride * 128 + 1;
  const row = (y: number, filter: number, enough: number): number => {
    const from = y * (stride + 1),
      to = y * stride;
    let sum = 0;
    raw[from] = filter;
    for (let x = 0; x < stride && sum < enough; x++) {
      const left = x < step ? 0 : values[to + x - step]!,
        up = y ? values[to + x - stride]! : 0,
        corner = x < step || !y ? 0 : values[to + x - stride - step]!,
        value = (values[to + x]! - predicted(filter, left, up, corner)) & 255;
      raw[from + 1 + x] = value;
      sum += value < 128 ? value : 256 - value;
    }
    return sum;
  };
  for (let y = 0; y * stride < values.length; y++) {
    let best = 0,
      least = most;
    for (const filter of FILTERS) {
      const sum = row(y, filter, least);
      if (sum < least) [best, least] = [filter, sum];
    }
    row(y, best, most);
  }
}

type Opened = Readonly<{
  width: number;
  height: number;
  kind: number;
  step: number;
  palette: Uint8Array;
  raw: Uint8Array;
  body: readonly [start: number, end: number];
}>;

function opened(bytes: Uint8Array): Opened {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    packed: Uint8Array[] = [];
  let palette = new Uint8Array(),
    body: Opened["body"] = [bytes.length, bytes.length];
  for (let at = 8; at < bytes.length; at += 12 + view.getUint32(at)) {
    const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8)),
      data = bytes.subarray(at + 8, at + 8 + view.getUint32(at));
    if (kind === "PLTE") palette = Uint8Array.from(data);
    if (kind !== "IDAT") continue;
    body = [packed.length ? body[0] : at, at + 12 + data.length];
    packed.push(data);
  }
  const [width, height, depth, kind, interlaced] = [
      view.getUint32(16),
      view.getUint32(20),
      bytes[24],
      bytes[25]!,
      bytes[28],
    ],
    step = CHANNELS[kind];
  if (depth !== 8 || interlaced || !step)
    throw new Error(`读不了这种 PNG：位深 ${depth}，颜色类型 ${kind}，隔行 ${interlaced}`);
  const raw = inflateSync(Buffer.concat(packed));
  if (raw.length !== (width * step + 1) * height) throw new Error("PNG 不完整");
  return { width, height, kind, step, palette, raw, body };
}

export function readPng(bytes: Uint8Array): Picture {
  const { width, height, kind, step, palette, raw } = opened(bytes),
    values = unfiltered(raw, width * step, height, step);
  if (kind === TRUECOLOR) return { width, height, rgb: values };
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++)
    for (let c = 0; c < 3; c++)
      rgb[i * 3 + c] =
        kind === PALETTE ? palette[values[i]! * 3 + c]! : values[i * step + (step < 3 ? 0 : c)]!;
  return { width, height, rgb };
}

function chunk(kind: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length),
    view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(Buffer.from(kind), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function bleed(rgba: Uint8Array, width: number, height: number): Uint8Array {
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

export function bled(png: Uint8Array): Uint8Array {
  const { width, height, kind, step, raw, body } = opened(png);
  if (kind !== WITH_ALPHA) return png;
  const stride = width * step,
    rgba = unfiltered(raw, stride, height, step);
  let clear = 0;
  for (let alpha = 3; alpha < rgba.length; alpha += step) if (!rgba[alpha]) clear++;
  if (!clear || clear === width * height) return png;
  filtered(raw, bleed(rgba, width, height), stride, step);
  return Uint8Array.from(
    Buffer.concat([
      png.subarray(0, body[0]),
      chunk("IDAT", deflateSync(raw, { strategy: constants.Z_FILTERED })),
      png.subarray(body[1]),
    ]),
  );
}

export function writePng(picture: Picture | Clear): Uint8Array {
  const { width, height } = picture,
    [pixels, kind] =
      "rgba" in picture
        ? ([picture.rgba, WITH_ALPHA] as const)
        : ([picture.rgb, TRUECOLOR] as const);
  const head = new Uint8Array(13),
    view = new DataView(head.buffer),
    stride = width * CHANNELS[kind]!,
    raw = new Uint8Array((stride + 1) * height);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, kind], 8);
  for (let y = 0; y < height; y++)
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return Uint8Array.from(
    Buffer.concat([
      Uint8Array.from(SIGNATURE),
      chunk("IHDR", head),
      chunk("IDAT", zlibSync(raw)),
      chunk("IEND", new Uint8Array()),
    ]),
  );
}
