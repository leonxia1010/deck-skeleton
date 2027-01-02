import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { linkedOut } from "../deck/assets.ts";
import { plainMessage } from "../deck/error.ts";
import { textAt } from "../deck/read.ts";
import { metafileKind } from "../pptx/image-file.ts";
import { type Convert, markOf, WEB_IMAGES } from "../pptx/layer.ts";
import type { LayerImage } from "../pptx/reader.ts";
import { TooLargeError, tiffToPng } from "../pptx/raster.ts";
import { ValueError } from "../python.ts";
import { draw, drawn, findOffice, inWorkDir, LONG_WAIT, spoken } from "./compare.ts";
import { DECK_FILE, isRaw, type Json } from "./deck.ts";
import { type Drawing, fromPair, PAIR_SIZE, pairOf, readMetafile } from "./metafile.ts";
import { bled } from "./png.ts";
import { ORIGINAL } from "./uses.ts";

export const CONVERTED: readonly string[] = ["tiff", "emf", "wmf"];
const KINDS: Readonly<Record<string, string>> = {
  "image/tiff": "tiff",
  "image/x-emf": "emf",
  "image/emf": "emf",
  "image/x-wmf": "wmf",
  "image/wmf": "wmf",
};
const LARGEST = 32 * 1024 * 1024;
const QUIET_SECONDS = 90;
const MOST_FAILURES = 9;
const DEAD_AFTER = 2;
const USUAL_START = 8;
const USUAL_FILE = 1;

type Say = (line: string) => void;
type Waiting = Readonly<{ kind: string; drawing: Drawing; meanwhile: LayerImage | string }>;

export class Pictures {
  private readonly known = new Map<string, LayerImage | string>();
  private readonly waiting = new Map<string, Waiting>();
  private missed = 0;
  private why = "";
  private vouched: ReadonlySet<string> | null = null;

  constructor(private readonly root: string | null = null) {}

  private standing(root: string, name: string, bytes: Uint8Array): LayerImage | null {
    const image = held(root, name);
    if (!image) return null;
    this.vouched ??= new Set(
      vectorsIn(JSON.parse(textAt(join(root, DECK_FILE))) as Json).flatMap(v =>
        isRaw(v) && typeof v.of === "string" && typeof v.file === "string"
          ? [`${v.of} ${v.file}`]
          : [],
      ),
    );
    return this.vouched.has(`${markOf(image.bytes)} ${name}.${metafileKind(bytes)}`)
      ? withOriginal(image, bytes)
      : image;
  }

  readonly convert: Convert = (type, bytes, name) => {
    const kind = KINDS[type],
      mark = basename(name);
    if (!kind) return null;
    const known = this.known.get(mark);
    if (known !== undefined) return known;
    const waiting = this.waiting.get(mark);
    if (waiting) return waiting.meanwhile;
    const image =
      asIs(bytes) ??
      (kind === "tiff"
        ? readTiff(bytes)
        : bytes.length > LARGEST
          ? `太大的 ${kind} 图片（${Math.ceil(bytes.length / 1024 / 1024)} MB）`
          : readMetafile(bytes));
    if (typeof image === "object" && "ratio" in image) {
      const meanwhile =
        (this.root !== null && this.standing(this.root, name, bytes)) || `${kind} 图片`;
      this.waiting.set(mark, { kind, drawing: image, meanwhile });
      return meanwhile;
    }
    const settled =
      image === "empty"
        ? `空的 ${kind} 图片`
        : image === "strange"
          ? `读不了的 ${kind} 图片`
          : typeof image === "string"
            ? image
            : withOriginal(image, bytes);
    this.known.set(mark, settled);
    return settled;
  };

  async draw(say: Say): Promise<boolean> {
    const waiting = new Map(this.waiting);
    this.waiting.clear();
    if (!waiting.size) return false;
    const office = findOffice();
    let images: ReadonlyMap<string, LayerImage | "empty"> = new Map();
    if (!office) this.why = "这台电脑上没有 LibreOffice。装了以后再导入一次就会搬";
    else {
      const wait = USUAL_START + waiting.size * USUAL_FILE;
      say(
        `正在把 ${waiting.size} 张 EMF、WMF 图片画成 PNG，大约要 ${spoken(wait)}…${wait > LONG_WAIT ? "不想等就按 Ctrl+C 停掉，这次就不导入" : ""}`,
      );
      const made = await drawAll(office, waiting, say).catch(error => ({
        images,
        why: plainMessage(error) ?? String(error),
      }));
      images = made.images;
      if (made.why) this.why = `LibreOffice 没出图（${made.why}）。再导入一次试试`;
    }
    for (const [mark, { kind, drawing, meanwhile }] of waiting) {
      const fresh = images.get(mark);
      if (fresh === undefined && typeof meanwhile === "string") this.missed++;
      this.known.set(
        mark,
        fresh === undefined
          ? meanwhile
          : fresh === "empty"
            ? `LibreOffice 画不出来的 ${kind} 图片`
            : withOriginal(fresh, drawing.bytes),
      );
    }
    return images.size > 0;
  }

  left(): string[] {
    return this.missed ? [`EMF、WMF 图片有 ${this.missed} 张没搬过来：${this.why}`] : [];
  }
}

async function drawAll(
  office: string,
  waiting: ReadonlyMap<string, Waiting>,
  say: Say,
): Promise<{ images: Map<string, LayerImage | "empty">; why: string | null }> {
  return inWorkDir("deck-metafile-", async work => {
    const images = new Map<string, LayerImage | "empty">(),
      stopped = new Set<string>();
    let left = [...waiting.keys()],
      failures = 0;
    for (const mark of left) {
      await Bun.sleep(0);
      writeFileSync(join(work, `${mark}.pptx`), pairOf(waiting.get(mark)!.drawing));
    }
    while (left.length) {
      const folder = join(work, `run-${failures}`);
      mkdirSync(folder);
      const failed = await draw(
          office,
          folder,
          left.map(mark => join(work, `${mark}.pptx`)),
          PAIR_SIZE,
          QUIET_SECONDS,
          () => readdirSync(folder).length,
        ),
        missing: string[] = [];
      for (const mark of left) {
        await Bun.sleep(0);
        const pair = drawn(join(folder, `${mark}.png`), PAIR_SIZE);
        if (pair) images.set(mark, fromPair(pair, waiting.get(mark)!.drawing.ratio));
        else missing.push(mark);
      }
      if (failed !== null) failures++;
      if (images.size ? failures === MOST_FAILURES : failed === null || failures === DEAD_AFTER)
        return { images, why: failed ?? "跑完了，没写出图" };
      if (failed === null) break;
      const [at, ...rest] = missing;
      left = at === undefined || stopped.has(at) ? rest : [...rest, at];
      if (at !== undefined) stopped.add(at);
      if (left.length) say(`LibreOffice 没画完（${failed}），剩下的 ${left.length} 张再画一次…`);
    }
    for (const mark of waiting.keys()) if (!images.has(mark)) images.set(mark, "empty");
    return { images, why: null };
  });
}

export function converting(root: string, converted: readonly string[]): Convert {
  const known = new Map<string, LayerImage | string | null>();
  return (type, bytes, name) => {
    const kind = KINDS[type];
    if (!kind || !converted.includes(kind)) return null;
    const had = known.get(name);
    if (had !== undefined) return had;
    const image = held(root, name);
    const read = kind !== "tiff" && keeps(root, name, bytes) ? withOriginal(image, bytes) : image;
    known.set(name, read);
    return read;
  };
}

const vectorsIn = (node: Json): Json[] =>
  Array.isArray(node)
    ? node.flatMap(vectorsIn)
    : isRaw(node)
      ? Object.entries(node).flatMap(([key, v]) => (key === ORIGINAL ? [v] : vectorsIn(v)))
      : [];

function withOriginal<T extends LayerImage | null>(image: T, bytes: Uint8Array): T {
  const kind = metafileKind(bytes);
  return image && kind ? { ...image, original: { kind, bytes } } : image;
}

function keeps(root: string, name: string, bytes: Uint8Array): boolean {
  const file = join(root, `${name}.${metafileKind(bytes)}`);
  return existsSync(file) && !linkedOut(root, file) && readFileSync(file).equals(bytes);
}

function held(root: string, name: string): LayerImage | null {
  for (const type of ["image/png", "image/jpeg"]) {
    const file = join(root, `${name}.${WEB_IMAGES[type]}`);
    if (existsSync(file)) return { type, bytes: readFileSync(file) };
  }
  return null;
}

function asIs(bytes: Uint8Array): LayerImage | null {
  const starts = (head: readonly number[]) => head.every((byte, k) => bytes[k] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47])) return { type: "image/png", bytes };
  return starts([0xff, 0xd8, 0xff]) ? { type: "image/jpeg", bytes } : null;
}

function readTiff(bytes: Uint8Array): LayerImage | string {
  try {
    return { type: "image/png", bytes: bled(tiffToPng(bytes)) };
  } catch (error) {
    if (!(error instanceof ValueError)) throw error;
    return error instanceof TooLargeError
      ? `太大的 tiff 图片（${error.message}）`
      : "读不了的 tiff 图片";
  }
}
