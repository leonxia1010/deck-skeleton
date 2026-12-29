import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ArchiveError } from "../deck/archive.ts";
import { linkedOut } from "../deck/assets.ts";
import { DeckError } from "../deck/error.ts";
import { fontFaces } from "../deck/fonts.ts";
import { layOut } from "./archive.ts";
import { assemble, lookOf, pageHtml } from "./build.ts";
import { type Deck, loadDeck } from "./deck.ts";
import { cutOf } from "./flatten.ts";
import { checkWeb } from "./webblock.ts";

type Held = { id: string; tmp: string; deck: Deck; html?: string };

const HELD = /^deck-then-(\d+)-/;
const open = new Set<Past>();

export const closeAll = (): void => open.forEach(past => past.close());

function running(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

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
    throw new ArchiveError(`${what}：${e.message}`);
  }
}

export class Past {
  private held: Held | null = null;

  constructor(private readonly root: string) {}

  private async open(id: string): Promise<Held> {
    if (this.held?.id === id) return this.held;
    this.close();
    if (!open.size) sweep();
    const tmp = mkdtempSync(join(tmpdir(), `deck-then-${process.pid}-`)),
      dir = join(tmp, "deck");
    try {
      mkdirSync(dir);
      layOut(this.root, id, dir);
      const deck = await drawable("那一份用现在的骨架拼不出来", () => ({
        ...loadDeck(dir),
        stillsFrom: this.root,
      }));
      for (const { file } of deck.config.fonts) {
        const [there, here] = [join(dir, file), join(this.root, file)];
        if (existsSync(there) || !existsSync(here) || linkedOut(this.root, file)) continue;
        mkdirSync(dirname(there), { recursive: true });
        copyFileSync(here, there);
      }
      this.held = { id, tmp, deck };
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      throw e;
    }
    if (!open.size) process.once("exit", closeAll);
    open.add(this);
    return this.held;
  }

  close(): void {
    if (this.held) rmSync(this.held.tmp, { recursive: true, force: true });
    this.held = null;
  }

  async deck(id: string): Promise<Deck> {
    return (await this.open(id)).deck;
  }

  async view(id: string): Promise<string> {
    const held = await this.open(id),
      versions = held.deck.config.versions;
    return (held.html ??= (
      await drawable("那一份用现在的骨架拼不出来", () =>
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

  async page(id: string, name: string): Promise<{ secs: string[]; look: string; fonts: string }> {
    const { deck } = await this.open(id),
      page = deck.pages.find(p => p.name === name);
    if (!page) throw new ArchiveError("那一份存档里没有这一页");
    return drawable("那一页用现在的骨架画不出来", async () => {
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
