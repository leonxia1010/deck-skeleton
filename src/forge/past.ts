import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { ArchiveError } from "../deck/archive.ts";
import { linkedOut } from "../deck/assets.ts";
import { DeckError } from "../deck/error.ts";
import { fontFaces } from "../deck/fonts.ts";
import { running } from "../deck/output.ts";
import { expandUser } from "../pptx/blocks/image.ts";
import { keptApart, layOut } from "./archive.ts";
import { assemble, lookOf, pageHtml } from "./build.ts";
import { type Deck, loadDeck } from "./deck.ts";
import { cutOf } from "./flatten.ts";
import { everyLine } from "./shown.ts";
import { folderOf } from "./stills.ts";
import { filesUsed, named as keyed } from "./uses.ts";
import { checkWeb, webSources } from "./webblock.ts";
import { onDisk } from "./webfile.ts";

export type Drawn = { secs: string[]; look: string; fonts: string };
export type Laid = { readonly deck: Deck; readonly lent: readonly string[] };
type Held = Laid & { tree: string; tmp: string; html?: string };

export const UNREADABLE = "那一份用现在的骨架拼不出来";
const UNDRAWN = "那一页用现在的骨架画不出来";
const HELD = /^deck-then-(\d+)-/;
const open = new Set<Past>();

export const closeAll = (): void => open.forEach(past => past.close());

function sweep(): void {
  for (const name of readdirSync(tmpdir())) {
    const pid = HELD.exec(name)?.[1];
    if (pid !== undefined && !running(Number(pid)))
      rmSync(join(tmpdir(), name), { recursive: true, force: true });
  }
}

export async function drawable<T>(what: string, job: () => T | Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    throw new ArchiveError(`${what}：${everyLine(e.message)}`);
  }
}

const named = ({ root, raw, pages, config }: Deck): string[] => [
  ...new Set([
    ...[raw, ...pages.map(page => page.raw)].flatMap(node => filesUsed(onDisk(root), node)),
    ...[config.pptx.template, config.favicon].filter(Boolean),
  ]),
];

const pictures = ({ raw, pages }: Deck): Set<string> =>
  new Set(
    [raw, ...pages.map(page => page.raw)]
      .flatMap(keyed)
      .filter(([key]) => key === "image" || key === "bg_image")
      .map(([, path]) => path),
  );

function sourcesIn(deck: Deck, drawn: string): Record<string, string> {
  try {
    return webSources(deck, drawn);
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return {};
  }
}

type Lending = (deck: Deck) => string[];
export const fontsIn: Lending = deck => deck.config.fonts.map(({ file }) => file);
export const nothing: Lending = () => [];
const allIn: Lending = deck => [...fontsIn(deck), ...named(deck)];

function lend(root: string, deck: Deck, lending: Lending): string[] {
  const fonts = fontsIn(deck),
    fromHome = pictures(deck),
    isFile = (path: string) => existsSync(path) && statSync(path).isFile(),
    lent: string[] = [];
  for (const path of new Set(lending(deck))) {
    const outside = fromHome.has(path) ? expandUser(path) : path;
    if (isAbsolute(outside)) {
      if (isFile(outside)) lent.push(path);
      continue;
    }
    const [there, here] = [resolve(deck.root, path), resolve(root, path)];
    if (existsSync(there) || !isFile(here)) continue;
    if (!fonts.includes(path) && !keptApart(root, path)) continue;
    mkdirSync(dirname(there), { recursive: true });
    if (linkedOut(root, path)) symlinkSync(realpathSync(here), there);
    else {
      copyFileSync(here, there);
      lent.push(path);
    }
  }
  return lent;
}

export class Past {
  private held: Held | null = null;

  constructor(
    private readonly root: string,
    private readonly lending = allIn,
  ) {}

  private async open(tree: string, unreadable = UNREADABLE): Promise<Held> {
    if (this.held?.tree === tree) return this.held;
    this.close();
    if (!open.size) sweep();
    const tmp = mkdtempSync(join(tmpdir(), `deck-then-${process.pid}-`)),
      dir = join(tmp, this.root);
    try {
      mkdirSync(dir, { recursive: true });
      layOut(this.root, tree, dir);
      const deck = await drawable(unreadable, () => ({
        ...loadDeck(dir),
        home: this.root,
      }));
      this.held = { tree, tmp, deck, lent: lend(this.root, deck, this.lending) };
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      throw e;
    }
    if (!open.size) process.once("exit", closeAll);
    open.add(this);
    return this.held;
  }

  close(): void {
    if (this.held)
      for (const gone of [this.held.tmp, folderOf(this.held.deck.root)])
        rmSync(gone, { recursive: true, force: true });
    this.held = null;
  }

  laid(tree: string): Promise<Laid> {
    return this.open(tree);
  }

  async deck(tree: string, unreadable?: string): Promise<Deck> {
    return (await this.open(tree, unreadable)).deck;
  }

  async view(tree: string): Promise<string> {
    const held = await this.open(tree),
      versions = held.deck.config.versions;
    return (held.html ??= (
      await drawable(UNREADABLE, () =>
        assemble(
          held.deck,
          cutOf(held.deck, {
            vid: versions.has("internal") ? "internal" : [...versions.keys()][0]!,
          }),
          undefined,
          checkWeb,
        ),
      )
    )[0]);
  }

  names(): string[] {
    return this.held?.deck.pages.map(page => page.name) ?? [];
  }

  async apart(tree: string, name: string): Promise<Drawn & { web: Record<string, string> }> {
    const { secs, ...drawn } = await this.page(tree, name),
      { deck } = await this.open(tree),
      still = secs.map(sec => sec.replaceAll(/ data-js="[^"]*"/g, ""));
    return {
      ...drawn,
      secs: still.map(sec => sec.replaceAll(/ data-(web|css)="/g, `$&${tree}/`)),
      web: Object.fromEntries(
        Object.entries(sourcesIn(deck, still.join(""))).map(([path, source]) => [
          `${tree}/${path}`,
          source,
        ]),
      ),
    };
  }

  async page(tree: string, name: string): Promise<Drawn> {
    const { deck } = await this.open(tree),
      page = deck.pages.find(p => p.name === name);
    if (!page) throw new ArchiveError("那一份存档里没有这一页");
    return drawable(UNDRAWN, async () => {
      const { secs } = pageHtml(deck, `pages/${page.file}`);
      return {
        secs,
        look: lookOf(deck),
        fonts: deck.config.fonts.length
          ? await fontFaces(deck.root, secs.join(""), deck.config.fonts)
          : "",
      };
    });
  }
}
