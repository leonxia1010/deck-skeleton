import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Chrome, evaluate, load, openPage, workDir } from "../deck/chrome.ts";
import { DeckError } from "../deck/error.ts";
import { blockWhere, type Deck, layersOf, type Raw } from "./deck.ts";
import { frameOf } from "./frame.ts";
import { GUEST_SCRIPT } from "./web/live.ts";
import { escapeHtml, SCALE } from "./web/paint.ts";
import { inAssets, isFile, pack, type Packed } from "./webfile.ts";

type Placed = { where: string; block: Raw };
type Shot = { page: string; html: string; out: string; width: number; height: number };

const SHOTS = join(tmpdir(), "deck-forge-stills");
const CARRIED = ["id", "bbox", "left", "top", "width", "height", "rot", "for", "step", "enter", "desc"];
const SHARPNESS = 2;
const SETTLE = `(async () => {
  const wait = ms => new Promise(done => setTimeout(done, ms));
  await document.fonts.ready;
  await Promise.all([...document.images].map(image => image.decode().catch(() => {})));
  await wait(800);
  for (const move of document.getAnimations()) {
    try { move.finish(); } catch { move.pause(); move.currentTime = 0; }
  }
  await wait(100);
})()`;

const isWeb = (block: Raw) => block.html !== undefined;

function webBlocks(deck: Deck): Placed[] {
  const within = (list: readonly Raw[], where: (id: string | null) => string): Placed[] =>
    list.flatMap(block => [...(isWeb(block) ? [{ where: where(typeof block.id === "string" ? block.id : null), block }] : []), ...(Array.isArray(block.group) ? within(block.group as Raw[], where) : [])]);
  return [
    ...layersOf(deck).flatMap(([name, layer]) => [...layer.blocks].flatMap(([lang, list]) => within(list, blockWhere(name, lang)))),
    ...deck.pages.flatMap(page => [...page.sides].flatMap(([lang, side]) => within(side.blocks, blockWhere(`pages/${page.file}`, lang)))),
  ];
}

function sizeOf(block: Raw): [width: number, height: number] | null {
  const frame = frameOf(block);
  return frame && frame[2] > 0 && frame[3] > 0 ? [Math.round(frame[2] * SCALE), Math.round(frame[3] * SCALE)] : null;
}

function wrongFile(root: string, value: unknown, key: string, example: string, kind: RegExp, what: string): string | null {
  if (typeof value !== "string" || !value) return `${key} 要写${what}的路径，如 "${example}"`;
  if (!inAssets(value)) return `${key} 写的 ${value} 不在 assets/ 里。挪到 assets/ 下面，存档和拷贝稿子才带得上它`;
  if (!kind.test(value)) return `${key} 写的 ${value} 不是${what}`;
  return isFile(join(root, value)) ? null : `找不到 ${key} 写的 ${value}`;
}

function faults(root: string, { where, block }: Placed): string[] {
  const html = wrongFile(root, block.html, "html", "assets/web/demo.html", /\.html?$/i, " HTML 文件");
  const said = [html, block.poster === undefined ? null : wrongFile(root, block.poster, "poster", "assets/web/demo.png", /\.(png|jpe?g|gif|webp|svg)$/i, "图片"), sizeOf(block) ? null : "要写 bbox，宽和高都大于 0"];
  if (!html) {
    try {
      if (!/<[a-z!]/i.test(pack(root, block.html as string).html)) said.push(`html 写的 ${block.html} 不是 HTML 文件`);
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      said.push(e.message);
    }
  }
  return said.filter(why => why !== null).map(why => `${where}：${why}`);
}

const shotOf = (sha: string, [width, height]: readonly [number, number]) => join(SHOTS, `${sha}-${width}x${height}.png`);

function packedIn(root: string, page: string): Packed | null {
  try {
    return pack(root, page);
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return null;
  }
}

function stillOf(root: string, block: Raw): string {
  if (typeof block.poster === "string") return block.poster;
  const missing = `${block.html} 的静止图`, size = sizeOf(block), packed = typeof block.html === "string" ? packedIn(root, block.html) : null;
  if (!size || !packed) return missing;
  const exact = shotOf(packed.sha, size);
  if (existsSync(exact)) return exact;
  const near = existsSync(SHOTS) ? readdirSync(SHOTS).find(name => name.startsWith(`${packed.sha}-`)) : undefined;
  return near ? join(SHOTS, near) : missing;
}

export function asPicture(root: string, block: Raw): Raw {
  if (Array.isArray(block.group)) return { ...block, group: (block.group as Raw[]).map(kid => asPicture(root, kid)) };
  if (!isWeb(block)) return block;
  return { ...Object.fromEntries(CARRIED.flatMap(key => (block[key] === undefined ? [] : [[key, block[key]]]))), image: stillOf(root, block), _web: block.html! };
}

async function shoot(shots: readonly Shot[]): Promise<string[]> {
  const work = workDir("deck-still-"), left = [...shots];
  try {
    const chrome = Chrome.open(join(work.path, "chrome"));
    try {
      const s = await openPage(chrome);
      await chrome.call("Emulation.setEmulatedMedia", { media: "screen", features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, s);
      await chrome.call("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } }, s);
      mkdirSync(SHOTS, { recursive: true });
      while (left.length) {
        const { html, out, width, height } = left[0]!, file = join(work.path, "still.html"), tmp = join(work.path, basename(out));
        writeFileSync(file, `\ufeff${html}`);
        await chrome.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: SHARPNESS, mobile: false }, s);
        await load(chrome, s, file, "", SETTLE);
        const { data } = await chrome.call("Page.captureScreenshot", { format: "png" }, s);
        writeFileSync(tmp, Buffer.from(data, "base64"));
        renameSync(tmp, out);
        left.shift();
      }
    } finally {
      await chrome.close();
    }
    return [];
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return [`${[...new Set(left.map(shot => shot.page))].join("、")} 没截成静止图（${e.message}）。不放映时和 PPTX 里只有一个虚线框。给这一块写 poster，或装好 Chrome 再来一次`];
  } finally {
    work.close(false);
  }
}

export async function readyWeb(deck: Deck): Promise<string[]> {
  const blocks = webBlocks(deck), wrong = blocks.flatMap(placed => faults(deck.root, placed));
  if (wrong.length) throw new DeckError(wrong.join("\n"));
  const pages = [...new Set(blocks.map(({ block }) => block.html as string))];
  const remote = pages.flatMap(page => pack(deck.root, page).remote.map(url => `${page} 引了网上的 ${url}，断网放映时出不来。存进 assets/ 再引`));
  const shots = new Map(blocks.filter(({ block }) => block.poster === undefined).map(({ block }) => {
    const page = block.html as string, { html, sha } = pack(deck.root, page), [width, height] = sizeOf(block)!, out = shotOf(sha, [width, height]);
    return [out, { page, html, out, width, height }];
  }));
  const missing = [...shots.values()].filter(({ out }) => !existsSync(out));
  return [...remote, ...(missing.length ? await shoot(missing) : [])];
}

export function webSources(deck: Deck, drawn: string): Record<string, string> {
  const pages = new Set(webBlocks(deck).map(({ block }) => block.html as string));
  return Object.fromEntries([...pages].filter(page => drawn.includes(`data-web="${escapeHtml(page)}"`)).flatMap(page => {
    const packed = packedIn(deck.root, page);
    return packed ? [[page, packed.html + GUEST_SCRIPT]] : [];
  }));
}

export const webFilesIn = (root: string, page: string): string[] => packedIn(root, page)?.files ?? [];
