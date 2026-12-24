import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Chrome, evaluate, load, openPage, workDir } from "../deck/chrome.ts";
import { DeckError } from "../deck/error.ts";
import type { Deck, Raw } from "./deck.ts";
import { GUEST_SCRIPT } from "./web/live.ts";
import { fileMark } from "./web/paint.ts";
import { effectFiles } from "./effects.ts";
import { faultsIn, sizeOf, webBlocks } from "./uses.ts";
import { onDisk, pack } from "./webfile.ts";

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
const shotOf = (sha: string, [width, height]: readonly [number, number]) => join(SHOTS, `${sha}-${width}x${height}.png`);

function stillOf(root: string, block: Raw, editing: boolean): string {
  if (typeof block.poster === "string") return block.poster;
  const missing = `${block.html} 的静止图`, size = sizeOf(block);
  if (!size || typeof block.html !== "string") return missing;
  const { sha } = pack(onDisk(root), block.html), exact = shotOf(sha, size);
  if (existsSync(exact)) return exact;
  const near = editing && existsSync(SHOTS) ? readdirSync(SHOTS).find(name => name.startsWith(`${sha}-`)) : undefined;
  return near ? join(SHOTS, near) : missing;
}

export function asPicture(root: string, block: Raw, editing: boolean): Raw {
  if (Array.isArray(block.group)) return { ...block, group: (block.group as Raw[]).map(kid => asPicture(root, kid, editing)) };
  if (!isWeb(block)) return block;
  return { ...Object.fromEntries(CARRIED.flatMap(key => (block[key] === undefined ? [] : [[key, block[key]]]))), image: stillOf(root, block, editing), _web: block.html! };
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
  const shelf = onDisk(deck.root), blocks = webBlocks(deck), wrong = faultsIn(shelf, deck);
  if (wrong.length) throw new DeckError(wrong.map(({ where, why }) => `${where}：${why}`).join("\n"));
  const pages = [...new Set(blocks.map(({ block }) => block.html as string))];
  const remote = [...pages, ...new Set(effectFiles(deck).map(([, path]) => path))].flatMap(page => pack(shelf, page).remote.map(url => `${page} 引了网上的 ${url}，断网放映时出不来。存进 assets/ 再引`));
  const shots = new Map(blocks.filter(({ block }) => block.poster === undefined).map(({ block }) => {
    const page = block.html as string, { text: html, sha } = pack(shelf, page), [width, height] = sizeOf(block)!, out = shotOf(sha, [width, height]);
    return [out, { page, html, out, width, height }];
  }));
  const missing = [...shots.values()].filter(({ out }) => !existsSync(out));
  return [...remote, ...(missing.length ? await shoot(missing) : [])];
}

export function webSources(deck: Deck, drawn: string): Record<string, string> {
  const files = [...webBlocks(deck).map(({ block }) => ["web", block.html as string] as const), ...effectFiles(deck)];
  return Object.fromEntries(files.filter(([key, path]) => drawn.includes(fileMark(key, path))).map(([key, path]) => [path, pack(onDisk(deck.root), path).text + (key === "web" ? GUEST_SCRIPT : "")]));
}
