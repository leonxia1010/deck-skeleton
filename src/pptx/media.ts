import { dotsPerInch, identify, type ImageInfo, type MetafileKind } from "./image-file.ts";
import { type Package, type PartName, REL } from "./package.ts";
import { OSError, roundInt, ValueError } from "../python.ts";

export type ImagePart = Readonly<{ part: PartName; rId: string; info: ImageInfo }>;

export class UnidentifiedImageError extends OSError {
  override name = "UnidentifiedImageError";
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  BMP: "bmp",
  GIF: "gif",
  JPEG: "jpg",
  MPO: "jpg",
  PNG: "png",
  TIFF: "tiff",
  WMF: "wmf",
};
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  bmp: "image/bmp",
  emf: "image/x-emf",
  gif: "image/gif",
  jpg: "image/jpeg",
  png: "image/png",
  tiff: "image/tiff",
  wmf: "image/x-wmf",
};
const EMU_PER_INCH = 914400;
const byDigest = new WeakMap<Package, Map<string, PartName>>();

function sha1(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha1").update(bytes).digest("hex");
}

export function imageInfo(blob: Uint8Array): ImageInfo {
  const info = identify(blob);
  if (info === null)
    throw new UnidentifiedImageError("cannot identify image file <_io.BytesIO object>");
  return info;
}

function extension(info: ImageInfo): string {
  const ext = EXTENSIONS[info.format];
  if (ext === undefined) {
    const expected = Object.keys(EXTENSIONS)
      .map(key => `'${key}'`)
      .join(", ");
    throw new ValueError(
      `unsupported image format, expected one of: dict_keys([${expected}]), got '${info.format}'`,
    );
  }
  return ext;
}

function knownImages(pkg: Package): Map<string, PartName> {
  const cached = byDigest.get(pkg);
  if (cached) return cached;
  const targets = new Set<PartName>();
  for (const { rel } of pkg.iterRels())
    if (!rel.external && rel.type === REL.image) targets.add(rel.target as PartName);
  const known = new Map<string, PartName>();
  for (const target of targets) {
    const digest = sha1(pkg.data(target));
    if (!known.has(digest)) known.set(digest, target);
  }
  byDigest.set(pkg, known);
  return known;
}

function placed(
  pkg: Package,
  slide: PartName,
  blob: Uint8Array,
  extensionOf: () => string,
): Omit<ImagePart, "info"> {
  const known = knownImages(pkg);
  const digest = sha1(blob);
  let part = known.get(digest);
  if (part === undefined) {
    const ext = extensionOf();
    part = pkg.nextImagePartname(ext);
    pkg.add(part, CONTENT_TYPES[ext]!, blob);
    known.set(digest, part);
  }
  return { part, rId: pkg.relate(slide, REL.image, part) };
}

export function addImagePart(pkg: Package, slide: PartName, blob: Uint8Array): ImagePart {
  const at = placed(pkg, slide, blob, () => extension(imageInfo(blob)));
  return { ...at, info: imageInfo(pkg.data(at.part)) };
}

export function addMetafilePart(
  pkg: Package,
  slide: PartName,
  kind: MetafileKind,
  blob: Uint8Array,
): string {
  return placed(pkg, slide, blob, () => kind).rId;
}

export function scaledSize(
  info: ImageInfo,
  width: number,
  height: number,
): readonly [number, number] {
  const [horizontal, vertical] = dotsPerInch(info);
  const native = [
    Math.trunc((EMU_PER_INCH * info.width) / horizontal),
    Math.trunc((EMU_PER_INCH * info.height) / vertical),
  ] as const;
  if (width && height) return [width, height];
  if (width) return [width, roundInt(native[1] * (width / native[0]))];
  if (height) return [roundInt(native[0] * (height / native[1])), height];
  return native;
}
