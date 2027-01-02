import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { Chrome, load, openPage, workDir } from "../deck/chrome.ts";
import { DeckError } from "../deck/error.ts";
import { textAt } from "../deck/read.ts";
import { DECK_FILE, type Deck, type Raw } from "./deck.ts";
import { onDisk } from "./shelf.ts";
import { sizeOf, webBlocks } from "./uses.ts";
import { pack } from "./webfile.ts";

type Size = readonly [width: number, height: number];
type Shot = { page: string; html: string; out: string; size: Size };
type Lost = ReadonlyMap<string, string>;

const SHARPNESS = 2;
const BUSY_BYTES_A_PIXEL = 0.06;
const LOSSLESS = 100;
const NEAR_LOSSLESS = 95;
const PAGE_SECONDS = 10;
const LIGHT_SECONDS = 5;
const WHOLE_SECONDS = 60;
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

const OWNER = "deck.txt";
const LOOSE = /^[0-9a-f]{40}-\d+x\d+\.png$/;

const lostBefore = new Map<string, Lost>();
const unlit = new Map<string, ReadonlySet<string>>();
const turns = new Map<string, Promise<unknown>>();

const stillsDir = () => join(tmpdir(), "deck-forge-stills");
export const folderOf = (root: string) =>
  join(stillsDir(), createHash("sha1").update(root).digest("hex"));
const nameOf = (sha: string, [width, height]: Size) => `${sha}-${width}x${height}.png`;
const lightOf = (still: string) => still.replace(/png$/, "webp");
export const forWeb = (image: string): string =>
  dirname(dirname(image)) === stillsDir() && existsSync(lightOf(image)) ? lightOf(image) : image;
const inside = (folder: string) => (existsSync(folder) ? readdirSync(folder) : []);
const shelvesOf = ({ root, home }: Deck): string[] =>
  [...new Set([root, home])]
    .map(folderOf)
    .flatMap(folder => inside(folder).map(name => join(folder, name)));

export function stillOf(deck: Deck, block: Raw, editing: boolean): string | null {
  const shelf = onDisk(deck.root),
    size = sizeOf(block);
  if (!size || typeof block.html !== "string" || !shelf.has(block.html)) return null;
  const { sha } = pack(shelf, block.html),
    exact = nameOf(sha, size),
    taken = shelvesOf(deck);
  return (
    taken.find(still => basename(still) === exact) ??
    (editing
      ? taken.find(still => basename(still).startsWith(`${sha}-`) && still.endsWith(".png"))
      : undefined) ??
    null
  );
}

async function studio(chrome: Chrome): Promise<string> {
  const s = await openPage(chrome);
  await chrome.call(
    "Emulation.setEmulatedMedia",
    { media: "screen", features: [{ name: "prefers-reduced-motion", value: "reduce" }] },
    s,
  );
  await chrome.call(
    "Emulation.setDefaultBackgroundColorOverride",
    { color: { r: 0, g: 0, b: 0, a: 0 } },
    s,
  );
  await chrome.call("Page.setDownloadBehavior", { behavior: "deny" }, s);
  return s;
}

const captured = async (chrome: Chrome, s: string, how: object) =>
  Buffer.from((await chrome.call("Page.captureScreenshot", how, s)).data, "base64");

function placed(work: string, to: string, bytes: Buffer): Buffer {
  const taken = join(work, "still");
  writeFileSync(taken, bytes);
  mkdirSync(dirname(to), { recursive: true });
  renameSync(taken, to);
  return bytes;
}

async function shoot(
  chrome: Chrome,
  s: string,
  work: string,
  { html, out, size: [width, height] }: Shot,
): Promise<Buffer> {
  const file = join(work, "still.html");
  writeFileSync(file, `\ufeff${html}`);
  await chrome.call(
    "Emulation.setDeviceMetricsOverride",
    { width, height, deviceScaleFactor: SHARPNESS, mobile: false },
    s,
  );
  await load(chrome, s, file, "", SETTLE);
  return placed(work, out, await captured(chrome, s, { format: "png" }));
}

async function lighten(
  chrome: Chrome,
  s: string,
  work: string,
  { out, size: [width, height] }: Shot,
  png: Buffer,
): Promise<void> {
  const busy = png.length > width * height * SHARPNESS ** 2 * BUSY_BYTES_A_PIXEL;
  placed(
    work,
    lightOf(out),
    await captured(chrome, s, { format: "webp", quality: busy ? NEAR_LOSSLESS : LOSSLESS }),
  );
}

async function shootAll(shots: readonly Shot[]): Promise<Lost> {
  const lost = new Map<string, string>(),
    work = workDir("deck-still-");
  let end = Date.now() + WHOLE_SECONDS * 1000,
    lighting = true;
  const losing = (some: readonly Shot[], e: unknown, late: boolean) => {
    if (!(e instanceof DeckError)) throw e;
    for (const { out } of some) lost.set(out, late ? "网页太久没加载完" : e.message);
  };
  try {
    const chrome = Chrome.within(work.path);
    try {
      let s: string | null = null;
      for (const [k, shot] of shots.entries()) {
        if (Date.now() >= end) {
          losing(
            shots.slice(k).filter(({ out }) => !existsSync(out)),
            new DeckError("前面的网页一直截不成，这一块没再试"),
            false,
          );
          break;
        }
        chrome.until = end;
        s ??= await studio(chrome);
        chrome.until = Math.min(end, Date.now() + PAGE_SECONDS * 1000);
        let png: Buffer;
        try {
          png = await shoot(chrome, s, work.path, shot);
        } catch (e) {
          losing(existsSync(shot.out) ? [] : [shot], e, Date.now() >= chrome.until);
          s = null;
          continue;
        }
        end = Date.now() + WHOLE_SECONDS * 1000;
        if (!lighting) continue;
        const from = Date.now();
        chrome.until = from + LIGHT_SECONDS * 1000;
        try {
          await lighten(chrome, s, work.path, shot, png);
        } catch (e) {
          losing([], e, false);
          lighting = false;
          s = null;
        }
        end += Date.now() - from;
      }
    } finally {
      await chrome.close();
    }
  } catch (e) {
    losing(
      shots.filter(({ out }) => !lost.has(out) && !existsSync(out)),
      e,
      false,
    );
  } finally {
    work.close(false);
  }
  return lost;
}

function ownerGone(folder: string): boolean {
  const at = join(folder, OWNER),
    root = existsSync(at) ? textAt(at) : "",
    disk = /^\/Volumes\/[^/]+/.exec(root)?.[0];
  return (
    root !== "" && (disk === undefined || existsSync(disk)) && !existsSync(join(root, DECK_FILE))
  );
}

let tidied = false;
function tidy(): void {
  if (tidied) return;
  tidied = true;
  if (!lstatSync(stillsDir(), { throwIfNoEntry: false })?.isDirectory()) return;
  for (const entry of readdirSync(stillsDir(), { withFileTypes: true })) {
    const at = join(stillsDir(), entry.name);
    if (entry.isFile() ? LOOSE.test(entry.name) : entry.isDirectory() && ownerGone(at))
      rmSync(at, { recursive: true, force: true });
  }
}

function shotsOf(deck: Deck, folder: string): (Shot & { bare: boolean })[] {
  const shelf = onDisk(deck.root);
  return webBlocks(deck).map(({ block }) => {
    const page = block.html as string,
      { text: html, sha } = pack(shelf, page),
      size = sizeOf(block)!;
    return {
      page,
      html,
      out: join(folder, nameOf(sha, size)),
      size,
      bare: block.poster === undefined,
    };
  });
}

export const stillsHeld = (deck: Deck): number => shelvesOf(deck).length;

export function stillsWaiting(deck: Deck): number {
  const folder = folderOf(deck.root),
    taken = new Set(shelvesOf(deck).map(still => basename(still))),
    before = lostBefore.get(folder);
  return new Set(
    shotsOf(deck, folder)
      .filter(({ bare, out }) => bare && !taken.has(basename(out)) && !before?.has(out))
      .map(({ out }) => out),
  ).size;
}

export function stillLost(deck: Deck, block: Raw): boolean {
  const size = sizeOf(block),
    shelf = onDisk(deck.root),
    folder = folderOf(deck.root);
  if (!size || typeof block.html !== "string" || !shelf.has(block.html)) return true;
  return !!lostBefore.get(folder)?.has(join(folder, nameOf(pack(shelf, block.html).sha, size)));
}

export function stillsTaken(deck: Deck): (html: string) => string {
  const shelf = onDisk(deck.root),
    taken = shelvesOf(deck).map(still => basename(still));
  return html => {
    if (!shelf.has(html)) return "";
    const { sha } = pack(shelf, html);
    return taken
      .filter(name => name.startsWith(`${sha}-`))
      .sort()
      .join(" ");
  };
}

async function ready(deck: Deck, most: number): Promise<string[]> {
  const folder = folderOf(deck.root),
    shots = shotsOf(deck, folder);
  const kept = new Set(shots.flatMap(({ out }) => [out, lightOf(out)]));
  for (const name of inside(folder))
    if (name !== OWNER && !kept.has(join(folder, name)))
      rmSync(join(folder, name), { force: true });
  if (!kept.size) rmSync(folder, { recursive: true, force: true });
  const taken = new Set(shelvesOf(deck).map(still => basename(still))),
    has = (file: string) => taken.has(basename(file)),
    bare = [...new Map(shots.filter(shot => shot.bare).map(shot => [shot.out, shot])).values()],
    missing = bare.filter(({ out }) => !has(out)),
    dim = unlit.get(folder) ?? new Set<string>(),
    heavy = bare.filter(({ out }) => has(out) && !has(lightOf(out)) && !dim.has(out)),
    before = lostBefore.get(folder) ?? new Map<string, string>();
  const untried = [...missing.filter(({ out }) => !before.has(out)), ...heavy].slice(0, most),
    now = untried.length ? await shootAll(untried) : new Map<string, string>();
  const tried = new Set([...dim, ...untried.map(({ out }) => out)]),
    stillDim = new Set(
      bare.map(({ out }) => out).filter(out => tried.has(out) && !existsSync(lightOf(out))),
    );
  if (stillDim.size) unlit.set(folder, stillDim);
  else unlit.delete(folder);
  if (existsSync(folder) && !existsSync(join(folder, OWNER)))
    writeFileSync(join(folder, OWNER), deck.root);
  tidy();
  const lost = new Map(
    missing.flatMap(({ out }) =>
      now.has(out) || before.has(out) ? [[out, (now.get(out) ?? before.get(out))!]] : [],
    ),
  );
  if (lost.size) lostBefore.set(folder, lost);
  else lostBefore.delete(folder);
  if (!lost.size) return [];
  const pages = new Set(missing.filter(({ out }) => lost.has(out)).map(({ page }) => page));
  return [
    `${[...pages].join("、")} 没有静止图。不放映时和 PPTX、PDF 里只有一个虚线框。给这一块写 poster。没截成的原因：${[...new Set(lost.values())].join("；")}`,
  ];
}

export function readyStills(deck: Deck, most = Infinity): Promise<string[]> {
  const turn = (turns.get(deck.root) ?? Promise.resolve()).then(() => ready(deck, most));
  const settled: Promise<unknown> = turn
    .catch(() => {})
    .then(() => turns.get(deck.root) === settled && turns.delete(deck.root));
  turns.set(deck.root, settled);
  return turn;
}
