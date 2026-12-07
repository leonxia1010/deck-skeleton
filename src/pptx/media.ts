import { dotsPerInch, identify, type ImageInfo } from "./image-file.ts";
import { type Package, type PartName, REL } from "./package.ts";
import { OSError, roundInt, ValueError } from "./python.ts";

export type ImagePart = Readonly<{ part: PartName; rId: string; description: string; info: ImageInfo }>;

export class UnidentifiedImageError extends OSError {
  override name = "UnidentifiedImageError";
}

const EXTENSIONS: Readonly<Record<string, string>> = { BMP: "bmp", GIF: "gif", JPEG: "jpg", PNG: "png", TIFF: "tiff", WMF: "wmf" };
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  bmp: "image/bmp",
  gif: "image/gif",
  jpg: "image/jpeg",
  png: "image/png",
  tiff: "image/tiff",
  wmf: "image/x-wmf",
};
const EMU_PER_INCH = 914400;
const descriptions = new WeakMap<Package, Map<PartName, string>>();

function sha1(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha1").update(bytes).digest("hex");
}

export function imageInfo(blob: Uint8Array): ImageInfo {
  const info = identify(blob);
  if (info === null) throw new UnidentifiedImageError("cannot identify image file <_io.BytesIO object>");
  return info;
}

function extension(info: ImageInfo): string {
  const ext = EXTENSIONS[info.format];
  if (ext === undefined) {
    const expected = Object.keys(EXTENSIONS).map(key => `'${key}'`).join(", ");
    throw new ValueError(`unsupported image format, expected one of: dict_keys([${expected}]), got '${info.format}'`);
  }
  return ext;
}

function findBySha1(pkg: Package, digest: string): PartName | undefined {
  const seen = new Set<PartName>();
  for (const { rel } of pkg.iterRels()) {
    const target = rel.target as PartName;
    if (rel.external || rel.type !== REL.image || seen.has(target)) continue;
    seen.add(target);
    if (sha1(pkg.data(target)) === digest) return target;
  }
  return undefined;
}

function description(pkg: Package, part: PartName): string {
  return descriptions.get(pkg)?.get(part) ?? `image.${part.slice(part.lastIndexOf(".") + 1)}`;
}

export function addImagePart(pkg: Package, slide: PartName, blob: Uint8Array, filename: string | null): ImagePart {
  let part = findBySha1(pkg, sha1(blob));
  if (part === undefined) {
    const ext = extension(imageInfo(blob));
    part = pkg.nextImagePartname(ext);
    pkg.add(part, CONTENT_TYPES[ext]!, blob);
    if (filename !== null) {
      const known = descriptions.get(pkg) ?? new Map<PartName, string>();
      descriptions.set(pkg, known.set(part, filename));
    }
  }
  const rId = pkg.relate(slide, REL.image, part);
  return { part, rId, description: description(pkg, part), info: imageInfo(pkg.data(part)) };
}

export function scaledSize(info: ImageInfo, width: number, height: number): readonly [number, number] {
  const [horizontal, vertical] = dotsPerInch(info);
  const native = [Math.trunc((EMU_PER_INCH * info.width) / horizontal), Math.trunc((EMU_PER_INCH * info.height) / vertical)] as const;
  if (width && height) return [width, height];
  if (width) return [width, roundInt(native[1] * (width / native[0]))];
  if (height) return [roundInt(native[0] * (height / native[1])), height];
  return native;
}
