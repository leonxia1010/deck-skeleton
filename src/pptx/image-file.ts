import { OSError, roundInt } from "../python.ts";

export type ImageFormat = "PNG" | "JPEG" | "MPO" | "GIF" | "BMP" | "TIFF" | "WEBP";
export type MetafileKind = "emf" | "wmf";
export type ImageInfo = Readonly<{
  format: ImageFormat;
  width: number;
  height: number;
  dpi: readonly [number, number] | null;
}>;
export type LayerImage = Readonly<{
  type: string;
  bytes: Uint8Array;
  original?: Readonly<{ kind: MetafileKind; bytes: Uint8Array }>;
}>;
export type Convert = (type: string, bytes: Uint8Array, name: string) => LayerImage | string | null;

type Reader = Readonly<{
  u8: (at: number) => number;
  u16: (at: number) => number;
  u32: (at: number) => number;
}>;
type IfdValue = number | readonly number[] | Readonly<{ numerator: number; denominator: number }>;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const EMF_SIGNATURE = [0x20, 0x45, 0x4d, 0x46];
const PLACEABLE_WMF = [0xd7, 0xcd, 0xc6, 0x9a];
const CHUNK_ID = /^\w{4}$/;
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const BMP_HEADERS = new Set([40, 52, 56, 64, 108, 124]);
const ULTRA_HDR = new TextEncoder().encode(' hdrgm:Version="');
const DEFAULT_DPI = 72;

class Unidentified extends Error {}

function startsWith(bytes: Uint8Array, prefix: readonly number[] | Uint8Array, at = 0): boolean {
  return prefix.every((byte, index) => bytes[at + index] === byte);
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to));
}

function reader(bytes: Uint8Array, little: boolean): Reader {
  const need = (at: number, size: number) => {
    if (at < 0 || at + size > bytes.length) throw new Unidentified();
  };
  return {
    u8: at => (need(at, 1), bytes[at]!),
    u16: at => (
      need(at, 2),
      little ? bytes[at]! | (bytes[at + 1]! << 8) : (bytes[at]! << 8) | bytes[at + 1]!
    ),
    u32: at => {
      need(at, 4);
      const [a, b, c, d] = little
        ? [bytes[at + 3]!, bytes[at + 2]!, bytes[at + 1]!, bytes[at]!]
        : [bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!];
      return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
    },
  };
}

function safeRead(bytes: Uint8Array, at: number, size: number): Uint8Array {
  if (size <= 0) return new Uint8Array();
  if (at + size > bytes.length) throw new OSError("Truncated File Read");
  return bytes.subarray(at, at + size);
}

function png(bytes: Uint8Array): ImageInfo {
  const read = reader(bytes, false);
  let size: readonly [number, number] | null = null;
  let dpi: readonly [number, number] | null = null;
  for (let at = 8; ;) {
    const length = read.u32(at);
    const id = ascii(bytes, at + 4, at + 8);
    if (!CHUNK_ID.test(id)) throw new Unidentified();
    if (id === "IDAT" || id === "IEND" || id === "fdAT") break;
    const data = safeRead(bytes, at + 8, length);
    if (Bun.hash.crc32(bytes.subarray(at + 4, at + 8 + length)) !== read.u32(at + 8 + length))
      throw new Unidentified();
    const chunk = reader(data, false);
    if (id === "IHDR") size = [chunk.u32(0), chunk.u32(4)];
    if (id === "pHYs" && chunk.u8(8) === 1) dpi = [chunk.u32(0) * 0.0254, chunk.u32(4) * 0.0254];
    at += 12 + length;
  }
  if (!size || size[0] <= 0 || size[1] <= 0) throw new Unidentified();
  return { format: "PNG", width: size[0], height: size[1], dpi };
}

function ifd(data: Uint8Array, at: number, read: Reader): Map<number, IfdValue> {
  const entries = new Map<number, IfdValue>();
  const count = read.u16(at);
  for (let index = 0; index < count; index += 1) {
    const entry = at + 2 + index * 12;
    const [tag, type, items] = [read.u16(entry), read.u16(entry + 2), read.u32(entry + 4)];
    const width = ({ 1: 1, 3: 2, 4: 4, 5: 8, 7: 1 } as Record<number, number>)[type];
    if (!width) continue;
    const start = width * items <= 4 ? entry + 8 : read.u32(entry + 8);
    if (start + width * items > data.length) continue;
    const values = Array.from({ length: items }, (_, k) => {
      const offset = start + k * width;
      if (type === 1 || type === 7) return read.u8(offset);
      if (type === 3) return read.u16(offset);
      if (type === 4) return read.u32(offset);
      return { numerator: read.u32(offset), denominator: read.u32(offset + 4) };
    });
    if (values.length === 1) entries.set(tag, values[0]!);
    else if (values.every(value => typeof value === "number")) entries.set(tag, values as number[]);
  }
  return entries;
}

function tiffDirectory(data: Uint8Array): Map<number, IfdValue> {
  const little = startsWith(data, [0x49, 0x49, 0x2a, 0x00]);
  if (!little && !startsWith(data, [0x4d, 0x4d, 0x00, 0x2a])) throw new Unidentified();
  const read = reader(data, little);
  return ifd(data, read.u32(4), read);
}

function asFloat(value: IfdValue): number {
  if (typeof value === "number") return value;
  if ("numerator" in value)
    return value.denominator === 0 ? NaN : value.numerator / value.denominator;
  return NaN;
}

function exifDpi(exif: Uint8Array): readonly [number, number] {
  try {
    const tags = tiffDirectory(exif);
    const unit = tags.get(0x0128);
    const resolution = tags.get(0x011a);
    if (unit === undefined || resolution === undefined) return [DEFAULT_DPI, DEFAULT_DPI];
    let dpi = Array.isArray(resolution) ? resolution[0]! / resolution[1]! : asFloat(resolution);
    if (Number.isNaN(dpi)) return [DEFAULT_DPI, DEFAULT_DPI];
    if (unit === 3) dpi *= 2.54;
    return [dpi, dpi];
  } catch {
    return [DEFAULT_DPI, DEFAULT_DPI];
  }
}

function multiPicture(mp: Uint8Array): boolean {
  try {
    const tags = tiffDirectory(mp);
    const count = tags.get(0xb001);
    const entries = tags.get(0xb002);
    return (
      typeof count === "number" &&
      count > 1 &&
      Array.isArray(entries) &&
      entries.length >= count * 16
    );
  } catch {
    return false;
  }
}

function jpeg(bytes: Uint8Array): ImageInfo {
  const read = reader(bytes, false);
  let size: readonly [number, number] | null = null;
  let dpi: readonly [number, number] | null = null;
  let exif: Uint8Array | null = null;
  let mp: Uint8Array | null = null;
  const app1: Uint8Array[] = [];
  let at = 3;
  let current = 0xff;
  for (;;) {
    if (current !== 0xff) {
      current = read.u8(at++);
      continue;
    }
    const marker = read.u8(at++);
    if (marker === 0xff) continue;
    if (marker === 0x00) {
      current = read.u8(at++);
      continue;
    }
    if (marker < 0xc0) throw new Unidentified();
    if (marker >= 0xd0 && marker <= 0xd9) {
      current = read.u8(at++);
      continue;
    }
    const length = read.u16(at) - 2;
    const data = safeRead(bytes, at + 2, length);
    at += 2 + Math.max(length, 0);
    if (SOF.has(marker)) {
      const segment = reader(data, false);
      size = [segment.u16(3), segment.u16(1)];
      if (segment.u8(0) !== 8 || ![1, 3, 4].includes(segment.u8(5))) throw new Unidentified();
    }
    if (marker >= 0xe0 && marker <= 0xef) {
      if (marker === 0xe0 && startsWith(data, [0x4a, 0x46, 0x49, 0x46])) {
        if (data.length < 7) throw new Unidentified();
        if (data.length >= 12) {
          const segment = reader(data, false);
          const density = [segment.u16(8), segment.u16(10)] as const;
          if (data[7] === 1) dpi = density;
          else if (data[7] === 2) dpi = [density[0] * 2.54, density[1] * 2.54];
        }
      } else if (marker === 0xe1 && startsWith(data, [0x45, 0x78, 0x69, 0x66, 0, 0])) {
        exif = exif === null ? data.subarray(6) : new Uint8Array([...exif, ...data.subarray(6)]);
      } else if (marker === 0xe2 && startsWith(data, [0x4d, 0x50, 0x46, 0])) {
        mp = data.subarray(4);
      }
      if (marker === 0xe1) app1.push(data);
      if (dpi === null && exif !== null) dpi = exifDpi(exif);
    }
    if (marker === 0xda) break;
    current = read.u8(at++);
  }
  if (!size || size[0] <= 0 || size[1] <= 0) throw new Unidentified();
  const hdr = app1.some(data => data.some((_, index) => startsWith(data, ULTRA_HDR, index)));
  const format = mp !== null && multiPicture(mp) && !hdr ? "MPO" : "JPEG";
  return { format, width: size[0], height: size[1], dpi };
}

function gif(bytes: Uint8Array): ImageInfo {
  const read = reader(bytes, true);
  read.u8(12);
  return { format: "GIF", width: read.u16(6), height: read.u16(8), dpi: null };
}

function bmp(bytes: Uint8Array): ImageInfo {
  const read = reader(bytes, true);
  const headerSize = read.u32(14);
  const header = safeRead(bytes, 18, headerSize - 4);
  const fields = reader(header, true);
  if (headerSize === 12)
    return { format: "BMP", width: fields.u16(0), height: fields.u16(2), dpi: null };
  if (!BMP_HEADERS.has(headerSize))
    throw new OSError(`Unsupported BMP header type (${headerSize})`);
  const flipped = header[7] === 0xff;
  const height = flipped ? 2 ** 32 - fields.u32(4) : fields.u32(4);
  const dpi = [fields.u32(20) / 39.3701, fields.u32(24) / 39.3701] as const;
  return {
    format: "BMP",
    width: fields.u32(0),
    height,
    dpi: dpi[0] === 0 && dpi[1] === 0 ? null : dpi,
  };
}

function tiff(bytes: Uint8Array): ImageInfo {
  const tags = tiffDirectory(bytes);
  const width = tags.get(256);
  const height = tags.get(257);
  if (typeof width !== "number" || typeof height !== "number" || width <= 0 || height <= 0)
    throw new Unidentified();
  const xres = asFloat(tags.get(282) ?? 1);
  const yres = asFloat(tags.get(283) ?? 1);
  const unit = tags.get(296);
  let dpi: readonly [number, number] | null = null;
  if (xres !== 0 && yres !== 0) {
    if (unit === 2 || unit === undefined) dpi = [xres, yres];
    else if (unit === 3) dpi = [xres * 2.54, yres * 2.54];
  }
  return { format: "TIFF", width, height, dpi };
}

function webp(bytes: Uint8Array): ImageInfo {
  const read = reader(bytes, true);
  const kind = ascii(bytes, 12, 16);
  if (kind === "VP8 ")
    return {
      format: "WEBP",
      width: read.u16(26) & 0x3fff,
      height: read.u16(28) & 0x3fff,
      dpi: null,
    };
  if (kind === "VP8L") {
    const bits = read.u32(21);
    return {
      format: "WEBP",
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      dpi: null,
    };
  }
  if (kind === "VP8X") {
    const width = (read.u16(24) | (read.u8(26) << 16)) + 1;
    return { format: "WEBP", width, height: (read.u16(27) | (read.u8(29) << 16)) + 1, dpi: null };
  }
  throw new Unidentified();
}

function detect(bytes: Uint8Array): ((bytes: Uint8Array) => ImageInfo) | null {
  if (startsWith(bytes, PNG_MAGIC)) return png;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return jpeg;
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return gif;
  if (startsWith(bytes, [0x42, 0x4d])) return bmp;
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]))
    return tiff;
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return webp;
  return null;
}

export function identify(bytes: Uint8Array): ImageInfo | null {
  const parse = detect(bytes);
  if (!parse) return null;
  try {
    const info = parse(bytes);
    return info.width > 0 && info.height > 0 ? info : null;
  } catch (error) {
    if (error instanceof Unidentified) return null;
    throw error;
  }
}

export function metafileKind(bytes: Uint8Array): MetafileKind | null {
  if (bytes.length >= 88 && startsWith(bytes, [1, 0, 0, 0]) && startsWith(bytes, EMF_SIGNATURE, 40))
    return "emf";
  const start = startsWith(bytes, PLACEABLE_WMF) ? 22 : 0;
  return bytes.length >= start + 18 &&
    [1, 2].some(type => startsWith(bytes, [type, 0, 9, 0], start))
    ? "wmf"
    : null;
}

function intDpi(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DPI;
  const rounded = roundInt(value);
  return rounded < 1 || rounded > 2048 ? DEFAULT_DPI : rounded;
}

export function dotsPerInch(info: ImageInfo): readonly [number, number] {
  return info.dpi === null
    ? [DEFAULT_DPI, DEFAULT_DPI]
    : [intDpi(info.dpi[0]), intDpi(info.dpi[1])];
}
