import type { Convert, LayerImage } from "../pptx/layer.ts";
import { TooLargeError, tiffToPng } from "../pptx/raster.ts";
import { ValueError } from "../python.ts";

export const CONVERTED: readonly string[] = ["tiff"];
const KINDS: Readonly<Record<string, string>> = { "image/tiff": "tiff" };

export function converting(converted: readonly string[] = CONVERTED): Convert {
  const known = new Map<string, LayerImage | string>();
  return (type, bytes, name) => {
    const kind = KINDS[type];
    if (!kind || !converted.includes(kind)) return null;
    const image = known.get(name) ?? readTiff(bytes);
    known.set(name, image);
    return image;
  };
}

function asIs(bytes: Uint8Array): LayerImage | null {
  const starts = (head: readonly number[]) => head.every((byte, k) => bytes[k] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47])) return { type: "image/png", bytes };
  return starts([0xff, 0xd8, 0xff]) ? { type: "image/jpeg", bytes } : null;
}

function readTiff(bytes: Uint8Array): LayerImage | string {
  try {
    return asIs(bytes) ?? { type: "image/png", bytes: tiffToPng(bytes) };
  } catch (error) {
    if (!(error instanceof ValueError)) throw error;
    return error instanceof TooLargeError ? `太大的 tiff 图片（${error.message}）` : "读不了的 tiff 图片";
  }
}
