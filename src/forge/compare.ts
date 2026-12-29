import type { Element } from "@xmldom/xmldom";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { keepIn } from "../deck/assets.ts";
import { WORD_CHARS } from "../deck/chars.ts";
import { workDir } from "../deck/chrome.ts";
import { elements, find, iter } from "../pptx/oxml.ts";
import { validateDocument } from "../pptx/parser.ts";
import { renderDocument } from "../pptx/renderer.ts";
import type { JsonObject } from "../pptx/schema.ts";
import { shellParts } from "../pptx/shell.ts";
import { openTemplate } from "../pptx/template.ts";
import { applyBaselines, markBaselines } from "./baseline.ts";
import { type Layer, loadDeck, type Raw } from "./deck.ts";
import { flatten } from "./flatten.ts";
import { fromTemplate, listed, refKey, withoutOriginals } from "./import.ts";
import { type Picture, readPng, writePng } from "./png.ts";

const LINE_THICK = 400;
const LINE_PATCH = 2000;
const LINE_PIXELS = 1920 * 1080;
const THICK_STEP = 16;
const PATCH_STEP = 24;
const WIDTH = 1920;

const IMAGES = "review/template";
const OURS = /^\d+-.*\.png$/;
const UNNAMED = new RegExp(`[^${WORD_CHARS}]+`, "gu");
const NAME_LENGTH = 40;
const OFFICE_APP = "/Applications/LibreOffice.app/Contents/MacOS/soffice";
const START_SECONDS = 60;
const FILE_SECONDS = 3;
const USUAL_START = 8;
const USUAL_LAYOUT = 0.9;
const USUAL_MASTER = 0.04;
export const LONG_WAIT = 90;

const GAP = 12;
const GAP_GREY = 96;
const RED = [230, 0, 0] as const;
const FRAME = [255, 0, 128] as const;
const FRAME_WIDTH = 4;
const PALE = 0.3;

type Size = readonly [width: number, height: number];
type Box = readonly [left: number, top: number, right: number, bottom: number];
type Difference = Readonly<{ thick: number; patch: number; area: Box | null; steps: Uint8Array }>;
export type Compared = Readonly<
  { name: string } & (
    | { thick: number; patch: number; area: Box | null; image: string | null }
    | { why: string }
  )
>;

export function findOffice(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  if (env.SOFFICE) return Bun.which(env.SOFFICE);
  return Bun.which("soffice") ?? (existsSync(OFFICE_APP) ? OFFICE_APP : null);
}

export const spoken = (seconds: number) =>
  seconds > LONG_WAIT ? `${Math.ceil(seconds / 60)} 分钟` : `${Math.ceil(seconds / 10) * 10} 秒`;
export const secondsFor = (layouts: number, masters: number) =>
  USUAL_START + layouts * (USUAL_LAYOUT + USUAL_MASTER * masters);

function original(template: string, nth: number): Uint8Array {
  const { presentation } = openTemplate(template);
  presentation.addSlide(presentation.layouts()[nth]!);
  for (const part of shellParts(presentation)) {
    for (const style of iter(presentation.pkg.xml(part).documentElement!, ["p:style"])) {
      const properties = find(style.parentNode as Element, "p:spPr"),
        effects = properties && find(properties, "a:effectLst");
      if (effects && !elements(effects).length)
        find(style, "a:effectRef")?.setAttribute("idx", "0");
    }
  }
  return presentation.save();
}

export async function draw(
  office: string,
  work: string,
  files: readonly string[],
  [width, height]: Size,
  seconds: number,
  made: () => number = () => 0,
): Promise<string | null> {
  const size = JSON.stringify({
    PixelWidth: { type: "long", value: String(width) },
    PixelHeight: { type: "long", value: String(height) },
  });
  const profile = pathToFileURL(join(work, "profile")).href;
  let proc: ChildProcess;
  try {
    proc = spawn(
      office,
      [
        `-env:UserInstallation=${profile}`,
        "--headless",
        "--convert-to",
        `png:impress_png_Export:${size}`,
        "--outdir",
        work,
        ...files,
      ],
      { cwd: work, detached: true, stdio: "ignore" },
    );
  } catch (error) {
    return unstarted(error);
  }
  const stop = () => {
    try {
      process.kill(-proc.pid!, "SIGKILL");
    } catch {}
  };
  process.prependOnceListener("SIGINT", stop);
  process.prependOnceListener("SIGTERM", stop);
  let late = false,
    count = made(),
    since = performance.now();
  const timer = setInterval(() => {
    if (made() !== count) [count, since] = [made(), performance.now()];
    if (performance.now() - since < seconds * 1000) return;
    late = true;
    stop();
  }, 200);
  try {
    return await new Promise(resolve => {
      proc.once("error", error => resolve(unstarted(error)));
      proc.once("exit", code =>
        resolve(
          late
            ? `等了 ${seconds} 秒还没画完，停掉了`
            : code === 0
              ? null
              : `程序中途退出，退出码 ${code}`,
        ),
      );
    });
  } finally {
    clearInterval(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

const unstarted = (error: unknown) =>
  `启动不了：${(error as NodeJS.ErrnoException).code ?? String(error)}`;

export function drawn(path: string, [width, height]: Size): Picture | null {
  if (!existsSync(path)) return null;
  try {
    const picture = readPng(readFileSync(path));
    return picture.width === width && picture.height === height ? picture : null;
  } catch {
    return null;
  }
}

function addSteps(
  out: Uint8Array,
  { width, height, rgb: from }: Picture,
  { rgb: to }: Picture,
): void {
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) {
      const [r, g, b] = [from[i * 3]!, from[i * 3 + 1]!, from[i * 3 + 2]!];
      if (r === to[i * 3] && g === to[i * 3 + 1] && b === to[i * 3 + 2]) continue;
      let least = 255;
      for (let near = Math.max(y - 1, 0); near <= Math.min(y + 1, height - 1); near++)
        for (let beside = Math.max(x - 1, 0); beside <= Math.min(x + 1, width - 1); beside++) {
          const at = (near * width + beside) * 3;
          least = Math.min(
            least,
            Math.max(Math.abs(r - to[at]!), Math.abs(g - to[at + 1]!), Math.abs(b - to[at + 2]!)),
          );
        }
      out[i] = Math.max(out[i]!, least);
    }
}

const around = (a: Box | null, b: Box): Box =>
  a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b;

function thickIn(steps: Uint8Array, [width, height]: Size): { thick: number; area: Box | null } {
  let thick = 0,
    area: Box | null = null;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (
        steps[i]! <= THICK_STEP ||
        ![-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1].every(
          by => steps[i + by]! > THICK_STEP,
        )
      )
        continue;
      thick++;
      area = around(area, [x - 1, y - 1, x + 2, y + 2]);
    }
  return { thick, area };
}

function patchIn(steps: Uint8Array, [width, height]: Size): { patch: number; area: Box | null } {
  const seen = new Uint8Array(steps.length);
  let largest: { patch: number; area: Box | null } = { patch: 0, area: null };
  for (let start = 0; start < steps.length; start++) {
    if (steps[start]! <= PATCH_STEP || seen[start]) continue;
    const queue = [start];
    let patch = 0,
      left = width,
      top = height,
      right = 0,
      bottom = 0;
    seen[start] = 1;
    for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
      const x = i % width,
        y = (i - x) / width;
      patch++;
      [left, top, right, bottom] = [
        Math.min(left, x),
        Math.min(top, y),
        Math.max(right, x + 1),
        Math.max(bottom, y + 1),
      ];
      for (let near = Math.max(y - 1, 0); near <= Math.min(y + 1, height - 1); near++)
        for (let beside = Math.max(x - 1, 0); beside <= Math.min(x + 1, width - 1); beside++) {
          const k = near * width + beside;
          if (steps[k]! <= PATCH_STEP || seen[k]) continue;
          seen[k] = 1;
          queue.push(k);
        }
    }
    if (patch > largest.patch) largest = { patch, area: [left, top, right, bottom] };
  }
  return largest;
}

function difference(before: Picture, after: Picture): Difference {
  const size = [before.width, before.height] as const,
    steps = new Uint8Array(before.width * before.height);
  addSteps(steps, before, after);
  addSteps(steps, after, before);
  const { thick, area } = thickIn(steps, size),
    { patch, area: largest } = patchIn(steps, size);
  return { thick, patch, area: largest ? around(area, largest) : area, steps };
}

function panels(before: Picture, after: Picture, { area, steps }: Difference): Picture {
  const { width, height } = before,
    full = width * 3 + GAP * 2,
    rgb = new Uint8Array(full * height * 3);
  const at = (panel: number, x: number, y: number) => (y * full + panel * (width + GAP) + x) * 3;
  rgb.fill(GAP_GREY);
  for (let y = 0, i = 0; y < height; y++) {
    for (const [panel, { rgb: own }] of [before, after].entries())
      rgb.set(own.subarray(y * width * 3, (y + 1) * width * 3), at(panel, 0, y));
    for (let x = 0, to = at(2, 0, y); x < width; x++, i++, to += 3) {
      if (steps[i]! > THICK_STEP) [rgb[to], rgb[to + 1], rgb[to + 2]] = RED;
      else
        rgb.fill(
          255 -
            (255 - (before.rgb[i * 3]! + before.rgb[i * 3 + 1]! + before.rgb[i * 3 + 2]!) / 3) *
              PALE,
          to,
          to + 3,
        );
    }
  }
  const [left, top, right, bottom] = area!,
    out = FRAME_WIDTH * 2;
  const [x0, y0, x1, y1] = [
    Math.max(left - out, 0),
    Math.max(top - out, 0),
    Math.min(right + out, width),
    Math.min(bottom + out, height),
  ];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      if (Math.min(x - x0, y - y0, x1 - 1 - x, y1 - 1 - y) < FRAME_WIDTH)
        for (const panel of [0, 1]) rgb.set(FRAME, at(panel, x, y));
    }
  return { width: full, height, rgb };
}

export async function inWorkDir<T>(prefix: string, run: (path: string) => Promise<T>): Promise<T> {
  const work = workDir(prefix),
    closed = () => process.emit("SIGTERM");
  process.once("SIGHUP", closed);
  try {
    return await run(work.path);
  } finally {
    process.off("SIGHUP", closed);
    work.close(false);
  }
}

function emptied(root: string): string {
  keepIn(root, [IMAGES]);
  const folder = join(root, IMAGES);
  if (existsSync(folder))
    for (const name of readdirSync(folder)) if (OURS.test(name)) rmSync(join(folder, name));
  return folder;
}

export async function compareTemplate(
  template: string,
  root: string,
  office: string,
  only: ReadonlySet<string> | null = null,
  seconds?: number,
): Promise<Compared[]> {
  const folder = emptied(root),
    deck = loadDeck(root, true, new Map(), []),
    lang = deck.langs[0]!;
  const places = new Map(
    listed(openTemplate(template).presentation).map(([, from], nth) => [refKey(from), nth]),
  );
  const imported = (layer: Layer): Layer => ({
    ...layer,
    blocks: new Map(
      [...layer.blocks].map(([l, blocks]) => [l, withoutOriginals(blocks.filter(fromTemplate))]),
    ),
  });
  const layouts = [...deck.layouts].flatMap(([name, layer]) => {
    const nth = layer.from === null ? undefined : places.get(refKey(layer.from));
    return nth === undefined || (only && !only.has(name))
      ? []
      : [{ name, nth, layer: imported(layer) }];
  });
  const { doc } = flatten(
    {
      ...deck,
      master: imported(deck.master),
      layouts: new Map(layouts.map(({ name, layer }) => [name, layer])),
    },
    lang,
    null,
  );
  const size = [WIDTH, Math.round((WIDTH * deck.height) / deck.width)] as const,
    scale = (size[0] * size[1]) / LINE_PIXELS;
  return inWorkDir("deck-compare-", async work => {
    const files: string[] = [],
      all: Compared[] = [];
    for (const [k, { name, nth }] of layouts.entries()) {
      await Bun.sleep(0);
      const [before, after] = [`${k}-original.pptx`, `${k}-imported.pptx`] as const;
      writeFileSync(join(work, before), original(template, nth));
      const page = {
        ...doc,
        template,
        layouts: { [name]: (doc.layouts as Raw)[name]! },
        panels: [{ blocks: [], layout: name }],
      };
      const { bytes } = renderDocument(
        validateDocument(markBaselines(page) as JsonObject),
        root,
        [],
        root,
      );
      writeFileSync(join(work, after), applyBaselines(bytes));
      files.push(before, after);
    }
    const failed = await draw(
      office,
      work,
      files,
      size,
      seconds ?? START_SECONDS + FILE_SECONDS * files.length,
    );
    const scored = (name: string, k: number): Compared => {
      const [before, after] = ["original", "imported"].map(side =>
        drawn(join(work, `${k}-${side}.png`), size),
      ) as [Picture | null, Picture | null];
      if (!before || !after) return { name, why: failed ?? "跑完了，没写出图" };
      const found = difference(before, after),
        { thick, patch, area } = found;
      if (thick < LINE_THICK * scale && patch < LINE_PATCH * scale)
        return { name, thick, patch, area, image: null };
      const image = `${IMAGES}/${String(k + 1).padStart(2, "0")}-${Array.from(name.replace(UNNAMED, "-")).slice(0, NAME_LENGTH).join("").replace(/^-|-$/g, "")}.png`;
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, ".gitignore"), "*\n");
      writeFileSync(join(root, image), writePng(panels(before, after, found)));
      return { name, thick, patch, area, image };
    };
    for (const [k, { name }] of layouts.entries()) {
      await Bun.sleep(0);
      all.push(scored(name, k));
    }
    return all;
  });
}
