import { zlibSync } from "fflate";

export type Order = "II" | "MM";
export type Packing = "none" | "lzw" | "deflate" | "packbits";
export type Tags = Readonly<Record<number, readonly number[] | Uint8Array | null | undefined>>;
export type Picture = Readonly<{
  width: number;
  height: number;
  samples: readonly number[];
  photometric?: number;
  extra?: readonly number[];
  bits?: 8 | 16;
  order?: Order;
  packing?: Packing;
  predictor?: boolean;
  rows?: number;
  tile?: number;
  tags?: Tags;
  strips?: readonly Uint8Array[];
}>;

const COMPRESSION: Readonly<Record<Packing, number>> = {
  none: 1,
  lzw: 5,
  deflate: 8,
  packbits: 32773,
};
const CLEAR = 256,
  END = 257,
  FULL = 4094;
const LONG_TAGS = new Set([256, 257, 273, 278, 279, 324, 325]);

export function lzw(bytes: Uint8Array, end = true): Uint8Array {
  const out: number[] = [];
  let held = 0,
    count = 0,
    width = 9,
    next = 258,
    table = new Map<number, number>();
  const put = (code: number) => {
    held = (held << width) | code;
    for (count += width; count >= 8; count -= 8) out.push((held >> (count - 8)) & 255);
    held &= (1 << count) - 1;
  };
  put(CLEAR);
  let prefix = -1;
  for (const byte of bytes) {
    const known = prefix < 0 ? byte : table.get(prefix * 256 + byte);
    if (known !== undefined) {
      prefix = known;
      continue;
    }
    put(prefix);
    table.set(prefix * 256 + byte, next++);
    prefix = byte;
    if (next === FULL) {
      put(CLEAR);
      [width, next, table] = [9, 258, new Map()];
    } else if (next === 1 << width) width++;
  }
  if (prefix >= 0) {
    put(prefix);
    if (++next === 1 << width) width++;
  }
  if (end) put(END);
  if (count) out.push((held << (8 - count)) & 255);
  return Uint8Array.from(out);
}

function packbits(bytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let at = 0; at < bytes.length;) {
    let run = 1;
    while (run < 128 && bytes[at + run] === bytes[at]) run++;
    if (run > 1) out.push(257 - run, bytes[at]!);
    else out.push(0, bytes[at]!);
    at += run;
  }
  return Uint8Array.from(out);
}

const PACK: Readonly<Record<Packing, (bytes: Uint8Array) => Uint8Array>> = {
  none: bytes => bytes,
  lzw,
  deflate: bytes => zlibSync(bytes),
  packbits,
};

function numbers(values: readonly number[], size: 2 | 4, order: Order): Uint8Array {
  const view = new DataView(new ArrayBuffer(values.length * size));
  values.forEach((value, k) =>
    size === 2
      ? view.setUint16(k * 2, value, order === "II")
      : view.setUint32(k * 4, value, order === "II"),
  );
  return new Uint8Array(view.buffer);
}

export function tiff(picture: Picture): Uint8Array<ArrayBuffer> {
  const {
    width,
    height,
    samples,
    photometric = 2,
    extra,
    bits = 8,
    order = "II",
    packing = "none",
    predictor = false,
    tile,
    tags = {},
  } = picture;
  const channels = samples.length / width / height,
    rows = picture.rows ?? height,
    most = bits === 8 ? 255 : 65535;
  const row = (y: number, left: number, across: number): number[] => {
    const line = Array.from({ length: across * channels }, (_, k) => {
      const x = left + Math.floor(k / channels);
      return y < height && x < width ? samples[(y * width + x) * channels + (k % channels)]! : 0;
    });
    return predictor ? line.map((value, k) => (value - (line[k - channels] ?? 0)) & most) : line;
  };
  const piece = (top: number, left: number, across: number, down: number) => {
    const values = Array.from({ length: down }, (_, k) => row(top + k, left, across)).flat();
    return PACK[packing](bits === 8 ? Uint8Array.from(values) : numbers(values, 2, order));
  };
  const cells = tile
    ? Array.from({ length: Math.ceil(height / tile) }, (_, y) =>
        Array.from({ length: Math.ceil(width / tile) }, (_, x) =>
          piece(y * tile, x * tile, tile, tile),
        ),
      ).flat()
    : Array.from({ length: Math.ceil(height / rows) }, (_, k) =>
        piece(k * rows, 0, width, Math.min(rows, height - k * rows)),
      );
  const pieces = picture.strips ?? cells;
  const starts = pieces.map(
    (_, k) => 8 + pieces.slice(0, k).reduce((sum, { length }) => sum + length + (length & 1), 0),
  );
  const lengths = pieces.map(({ length }) => length);
  const body = pieces.reduce((sum, { length }) => sum + length + (length & 1), 8);
  const entries: Tags = {
    256: [width],
    257: [height],
    258: Array(channels).fill(bits),
    259: [COMPRESSION[packing]],
    262: [photometric],
    277: [channels],
    ...(tile
      ? { 322: [tile], 323: [tile], 324: starts, 325: lengths }
      : { 273: starts, 278: [rows], 279: lengths }),
    ...(predictor ? { 317: [2] } : {}),
    ...(extra ? { 338: extra } : {}),
    ...tags,
  };
  const list = Object.entries(entries)
    .flatMap(([tag, value]) => (value ? [[Number(tag), value] as const] : []))
    .sort(([a], [b]) => a - b);
  const directory = new Uint8Array(2 + list.length * 12 + 4),
    view = new DataView(directory.buffer),
    little = order === "II";
  const spill: Uint8Array[] = [];
  let free = body + directory.length;
  view.setUint16(0, list.length, little);
  list.forEach(([tag, value], k) => {
    const raw = value instanceof Uint8Array,
      wide = LONG_TAGS.has(tag),
      bytes = raw ? value : numbers(value, wide ? 4 : 2, order),
      at = 2 + k * 12;
    view.setUint16(at, tag, little);
    view.setUint16(at + 2, raw ? 7 : wide ? 4 : 3, little);
    view.setUint32(at + 4, value.length, little);
    if (bytes.length <= 4) return directory.set(bytes, at + 8);
    view.setUint32(at + 8, free, little);
    const padded = new Uint8Array(bytes.length + (bytes.length & 1));
    padded.set(bytes);
    spill.push(padded);
    free += padded.length;
  });
  const out = new Uint8Array(free);
  out.set(new TextEncoder().encode(order));
  out.set(numbers([42], 2, order), 2);
  out.set(numbers([body], 4, order), 4);
  pieces.forEach((bytes, k) => out.set(bytes, starts[k]!));
  out.set(directory, body);
  spill.reduce((at, bytes) => (out.set(bytes, at), at + bytes.length), body + directory.length);
  return out;
}

export function profile(space = "RGB ", size = 600): Uint8Array<ArrayBuffer> {
  const bytes = Uint8Array.from({ length: size }, (_, k) => (k * 7) & 255);
  numbers([size], 4, "MM").forEach((byte, k) => (bytes[k] = byte));
  new TextEncoder().encode(space).forEach((byte, k) => (bytes[16 + k] = byte));
  new TextEncoder().encode("acsp").forEach((byte, k) => (bytes[36 + k] = byte));
  return bytes;
}
