import type { Element } from "@xmldom/xmldom";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { linkedOut } from "../../deck/assets.ts";
import { type Paint, isGradient, rgbOf } from "../color.ts";
import { type BBox, type Context, type RenderEnv, paint, resolveBbox, warn } from "../context.ts";
import { identify, metafileKind, type MetafileKind } from "../image-file.ts";
import { addImagePart, addMetafilePart, imageInfo, type ImagePart, scaledSize } from "../media.ts";
import { emu, find, insertBefore, make, sub, xmlCompatible } from "../oxml.ts";
import { addPicture } from "../presentation.ts";
import { osError } from "../../oserror.ts";
import {
  decodeUtf8,
  fixed,
  floatStr,
  OSError,
  repr,
  roundInt,
  SPACE,
  str,
  truthy,
  ValueError,
} from "../../python.ts";
import { svgToPng, webpToPng } from "../raster.ts";
import { type Block, isObject, type JsonObject } from "../schema.ts";
import {
  cornerAdjustment,
  customGeometry,
  parseSvgPath,
  roundedCorners,
  roundedRectSegments,
} from "./geometry.ts";
import type { ShapeTree } from "./index.ts";
import { applyTransform, drawPlaceholder, finish, opacityOf, setPresetGeometry } from "./shapes.ts";

type Places = Readonly<{ env: Pick<RenderEnv, "baseDir" | "assetDirs" | "deckRoot"> }>;
type Original = Readonly<
  | { kind: MetafileKind; bytes: Uint8Array }
  | { lost: "missing" | "outside" | "unreadable" | "strange"; file: string }
>;
type Source = Readonly<{ path: string; blob: null } | { path: null; blob: Uint8Array }>;

const SVG_PIXELS_PER_POINT = 8 / 3;
const SVG_MIN_PIXELS = 256;
const DISTORTION_LIMIT = 1.05;
const PASS_THROUGH = new Set([".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff"]);
const IGNORED_STAT_ERRORS = new Set([
  "ENOENT",
  "ENOTDIR",
  "EBADF",
  "ELOOP",
  "ERR_INVALID_ARG_VALUE",
  "ERR_INVALID_ARG_TYPE",
]);
const PERCENTAGE = [-21474.83648, 21474.83647] as const;
const MARK = /^[0-9a-f]{12,64}$/;
const LOST = {
  missing: "was not found",
  outside: "is not a path inside the deck folder",
  unreadable: "could not be read",
  strange: "is not an EMF or WMF file",
} as const;
const CROP_SIDES = ["l", "t", "r", "b"] as const;

export function renderImage(shapes: ShapeTree, block: Block, ctx: Context): void {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, "image has no usable bbox; skipped");
    return;
  }
  const source = block.image!;
  const path = typeof source === "string" && source ? resolve(source, ctx) : null;
  if (path === null) {
    warn(
      ctx,
      `image not found: ${repr(source)}${leadsOut(source, ctx)}; a placeholder was drawn instead`,
    );
    drawPlaceholder(shapes, block, "image", bbox, label(block), ctx);
    return;
  }
  let loaded: Source;
  try {
    loaded = load(
      path,
      bbox,
      solidHex(paint(ctx, "stroke"), ctx),
      solidHex(paint(ctx, "fill"), ctx),
    );
  } catch (error) {
    if (!(error instanceof OSError || error instanceof ValueError)) throw error;
    warn(
      ctx,
      `image ${repr(source)} could not be read (${error.message}); a placeholder was drawn instead`,
    );
    drawPlaceholder(shapes, block, "image", bbox, label(block), ctx);
    return;
  }

  const clip: JsonObject = isObject(block.clip) ? block.clip : {};
  const frame = resolveBbox(clip) ?? bbox;
  const [left, top, width, height] = frame;
  const blob = loaded.blob ?? readBytes(loaded.path);
  const { rId, info } = imagePart(
    shapes,
    blob,
    originalOf(block, blob, ctx),
    source as string,
    ctx,
  );
  const [cx, cy] = scaledSize(info, emu(width), emu(height));
  const picture = addPicture(shapes.tree, rId, [emu(left), emu(top), cx, cy]);
  checkDistortion([info.width, info.height], bbox, source as string, ctx);
  if (truthy(block.desc))
    find(find(picture, "p:nvPicPr")!, "p:cNvPr")!.setAttribute(
      "descr",
      xmlCompatible(str(block.desc!)),
    );
  const blipFill = find(picture, "p:blipFill")!;
  if (frame.some((value, index) => value !== bbox[index])) crop(blipFill, bbox, frame);
  const spPr = find(picture, "p:spPr")!;
  clipGeometry(spPr, clip, width, height);
  const opacity = opacityOf(block);
  if (opacity < 1)
    sub(find(blipFill, "a:blip")!, "a:alphaModFix", { amt: roundInt(opacity * 100000) });
  applyTransform(spPr, block);
  finish(picture, block, "image", frame, ctx);
}

function imagePart(
  { presentation: { pkg }, part }: ShapeTree,
  blob: Uint8Array,
  original: Original | null,
  source: string,
  ctx: Context,
): Pick<ImagePart, "rId" | "info"> {
  if (original && "kind" in original)
    return {
      info: imageInfo(blob),
      rId: addMetafilePart(pkg, part, original.kind, original.bytes),
    };
  if (original)
    warn(
      ctx,
      `the original of image ${repr(source)} ${LOST[original.lost]}: ${repr(original.file)}; the image itself was written instead`,
    );
  return addImagePart(pkg, part, blob);
}

export function originalOf(
  block: JsonObject,
  picture: Uint8Array,
  places: Places,
): Original | null {
  const { file, of } = isObject(block.vector) ? block.vector : {};
  if (
    typeof of !== "string" ||
    !MARK.test(of) ||
    !createHash("sha256").update(picture).digest("hex").startsWith(of)
  )
    return null;
  if (typeof file !== "string" || !file) return { lost: "missing", file: "" };
  if (/^[/~]/.test(file) || file.split(/[/\\]/).includes("..") || leadsOut(file, places))
    return { lost: "outside", file };
  try {
    const path = resolve(file, places);
    if (path === null) return { lost: "missing", file };
    const bytes = readBytes(path),
      kind = metafileKind(bytes);
    return kind ? { kind, bytes } : { lost: "strange", file };
  } catch (error) {
    if (!(error instanceof OSError)) throw error;
    return { lost: "unreadable", file };
  }
}

function checkDistortion(
  pixels: readonly [number, number],
  bbox: BBox,
  source: string,
  ctx: Context,
): void {
  if (Math.min(...pixels) <= 0 || bbox[2] <= 0 || bbox[3] <= 0) return;
  const natural = pixels[0] / pixels[1];
  const placed = bbox[2] / bbox[3];
  const distortion = Math.max(natural / placed, placed / natural);
  if (distortion > DISTORTION_LIMIT) {
    warn(
      ctx,
      `image ${repr(source)} changes aspect ratio from ${fixed(natural, 2)} to ${fixed(placed, 2)} ` +
        `(${fixed(distortion, 2)}x distortion); adjust width/height to match the source ratio or add a clip window`,
    );
  }
}

function purePath(text: string): string {
  const parts = text.split("/").filter(part => part && part !== ".");
  const root = text.startsWith("/") ? "/" : "";
  return root + parts.join("/") || ".";
}

function baseName(text: string): string {
  return text.slice(text.lastIndexOf("/") + 1);
}

function label(block: Block): string {
  const desc = block.desc ?? null;
  if (truthy(desc)) return str(desc);
  const name = baseName(purePath(str(block.image!)));
  return name === "." ? "" : name;
}

function suffix(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot) : "";
}

export function expandUser(text: string): string {
  return text === "~" || text.startsWith("~/") ? homedir() + text.slice(1) : text;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch (error) {
    if (IGNORED_STAT_ERRORS.has((error as { code?: string }).code ?? "")) return false;
    throw osError(error, path);
  }
}

function candidates(source: string, ctx: Places): string[] {
  const path = expandUser(source);
  return path.startsWith("/")
    ? [purePath(path)]
    : [ctx.env.baseDir, ...ctx.env.assetDirs].map(root => purePath(`${root}/${path}`));
}

const outOfDeck = (path: string, { deckRoot }: Places["env"]) =>
  deckRoot !== null && linkedOut(deckRoot, path);

export function resolve(source: string, ctx: Places): string | null {
  return candidates(source, ctx).find(path => isFile(path) && !outOfDeck(path, ctx.env)) ?? null;
}

export function leadsOut(source: Block["image"], ctx: Places): string {
  return typeof source === "string" &&
    source &&
    candidates(source, ctx).some(path => outOfDeck(path, ctx.env))
    ? " (it is a link that leads outside the deck folder)"
    : "";
}

function readBytes(path: string): Uint8Array {
  try {
    return readFileSync(path);
  } catch (error) {
    throw osError(error, path);
  }
}

function solidHex(given: Paint | null, ctx: Context): string | null {
  return given !== null && !isGradient(given) ? `#${rgbOf(given, ctx.env.scheme)}` : null;
}

export function recolor(markup: string, strokeHex: string | null, fillHex: string | null): string {
  let text = markup;
  if (strokeHex)
    text = text.replace(
      new RegExp(`(stroke[${SPACE}]*=[${SPACE}]*["'])currentColor`, "g"),
      `$1${strokeHex}`,
    );
  if (fillHex)
    text = text.replace(
      new RegExp(`(fill[${SPACE}]*=[${SPACE}]*["'])currentColor`, "g"),
      `$1${fillHex}`,
    );
  const fallback = strokeHex ?? fillHex;
  return fallback ? text.replaceAll("currentColor", fallback) : text;
}

function convert(path: string): Uint8Array {
  const bytes = readBytes(path);
  const info = identify(bytes);
  if (info === null) throw new OSError(`cannot identify image file ${repr(path)}`);
  if (info.format !== "WEBP")
    throw new OSError(`converting ${info.format} images to PNG is not supported`);
  return webpToPng(bytes);
}

export function imageBytes(path: string, bbox: BBox): Uint8Array {
  const loaded = load(path, bbox, null, null);
  return loaded.blob ?? readBytes(loaded.path);
}

function load(path: string, bbox: BBox, stroke: string | null, fill: string | null): Source {
  const kind = suffix(path).toLowerCase();
  if (PASS_THROUGH.has(kind)) return { path, blob: null };
  if (kind === ".svg") {
    const markup = recolor(decodeUtf8(readBytes(path)).replace(/\r\n?/g, "\n"), stroke, fill);
    const pixels = Math.max(
      roundInt(Math.max(bbox[2], bbox[3]) * SVG_PIXELS_PER_POINT),
      SVG_MIN_PIXELS,
    );
    return { path: null, blob: svgToPng(markup, pixels) };
  }
  return { path: null, blob: convert(path) };
}

function sourceRect(blipFill: Element): Element {
  return (
    find(blipFill, "a:srcRect") ??
    insertBefore(blipFill, make(blipFill.ownerDocument!, "a:srcRect"), ["a:tile", "a:stretch"])
  );
}

function crop(blipFill: Element, imageBox: BBox, window: BBox): void {
  const [left, top, width, height] = imageBox;
  const [windowLeft, windowTop, windowWidth, windowHeight] = window;
  if (width <= 0 || height <= 0) return;
  const values = [
    (windowLeft - left) / width,
    (windowTop - top) / height,
    (left + width - windowLeft - windowWidth) / width,
    (top + height - windowTop - windowHeight) / height,
  ];
  values.forEach((value, index) => {
    const rect = sourceRect(blipFill);
    const name = CROP_SIDES[index]!;
    if (value === 0) {
      rect.removeAttribute(name);
      return;
    }
    if (value < PERCENTAGE[0] || value > PERCENTAGE[1]) {
      throw new ValueError(
        `value must be in range ${PERCENTAGE[0]} to ${PERCENTAGE[1]} inclusive, got ${floatStr(value)}`,
      );
    }
    rect.setAttribute(name, String(roundInt(value * 100000)));
  });
}

function clipGeometry(spPr: Element, clip: JsonObject, width: number, height: number): void {
  const preset = find(spPr, "a:prstGeom")!;
  if (Object.hasOwn(clip, "circle") || Object.hasOwn(clip, "ellipse")) {
    setPresetGeometry(spPr, "ellipse", []);
  } else if (Object.hasOwn(clip, "path")) {
    spPr.replaceChild(
      customGeometry(spPr.ownerDocument!, parseSvgPath(str(clip.path!)), width, height),
      preset,
    );
  } else if (Object.hasOwn(clip, "rect")) {
    const radius = clip.corner_radius;
    if ((typeof radius !== "number" && typeof radius !== "boolean") || Number(radius) <= 0) return;
    const partial = roundedCorners(clip);
    if (partial === null)
      setPresetGeometry(spPr, "roundRect", [
        ["adj", cornerAdjustment(Number(radius), width, height)],
      ]);
    else
      spPr.replaceChild(
        customGeometry(
          spPr.ownerDocument!,
          roundedRectSegments(width, height, Number(radius), partial),
          width,
          height,
        ),
        preset,
      );
  }
}
