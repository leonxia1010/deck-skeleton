import { existsSync, readdirSync, rmdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { assetsIn } from "../deck/assets.ts";
import { BrokenFile } from "../deck/error.ts";
import { textAt } from "../deck/read.ts";
import { CONFIG_FILE, type Json, parseRaw } from "./deck.ts";
import { sourceTexts } from "./book.ts";
import { readHistory } from "./history.ts";
import { folded, onDisk } from "./shelf.ts";
import { caseless } from "./shown.ts";
import { filesFrom } from "./webfile.ts";

type File = { path: string; pages: number; stamp: string };

const REFERS = /\.(html?|css|js)$/i;

export class Lent {
  private readonly files = new Map<string, File>();
  private readonly began = Date.now();

  constructor(private readonly root: string) {}

  hold(made: readonly string[], wanted: readonly string[] = made): string[] {
    this.settle();
    const { stamp } = onDisk(this.root);
    for (const path of made)
      this.files.set(folded(path), {
        path,
        pages: this.files.get(folded(path))?.pages ?? 0,
        stamp: stamp(path),
      });
    const held = wanted.flatMap(path => this.files.get(folded(path)) ?? []);
    for (const file of held) file.pages += 1;
    return held.map(({ path }) => path);
  }

  drop(paths: readonly string[]): string[] {
    for (const path of paths) {
      const file = this.files.get(folded(path));
      if (file && file.pages > 0) file.pages -= 1;
    }
    if (!this.settle()) return [];
    const shelf = onDisk(this.root),
      needed = this.reached(path => (this.files.get(folded(path))?.pages ?? 0) > 0),
      gone: string[] = [];
    for (const [key, { path, pages, stamp }] of this.files) {
      if (pages > 0 || needed.has(key)) continue;
      this.files.delete(key);
      if (shelf.stamp(path) !== stamp || shelf.strays(path)) continue;
      rmSync(join(this.root, path));
      this.sweep(dirname(path));
      gone.push(path);
    }
    return gone;
  }

  private settle(): boolean {
    if (!this.files.size) return true;
    const texts = this.texts();
    if (!texts) return false;
    const said = caseless(JSON.stringify(texts)),
      named = (path: string) => said.includes(folded(JSON.stringify(path).slice(1, -1)));
    const kept = this.reached(named);
    for (const [key, { path }] of this.files)
      if (named(path) || kept.has(key)) this.files.delete(key);
    return true;
  }

  private texts(): Json[] | null {
    const config = join(this.root, CONFIG_FILE);
    try {
      return [
        ...[...sourceTexts(this.root)].map(([file, text]) => parseRaw(text, file)),
        readHistory(this.root) as Json,
        ...(existsSync(config) ? [parseRaw(textAt(config), CONFIG_FILE)] : []),
      ];
    } catch (e) {
      if (!(e instanceof BrokenFile)) throw e;
      return null;
    }
  }

  private reached(from: (path: string) => boolean): Set<string> {
    const shelf = onDisk(this.root);
    return new Set(
      assetsIn(this.root)
        .files.filter(path => REFERS.test(path) && from(path))
        .flatMap(path => filesFrom(shelf, path).map(folded)),
    );
  }

  private sweep(folder: string): void {
    const at = join(this.root, folder);
    if (folder === "assets" || readdirSync(at).length || statSync(at).birthtimeMs < this.began)
      return;
    rmdirSync(at);
    this.sweep(dirname(folder));
  }
}
