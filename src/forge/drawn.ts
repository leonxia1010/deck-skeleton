import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { textAt } from "../deck/read.ts";
import { sha1, stamps } from "../deck/stamps.ts";
import type { Info } from "./build.ts";
import { DECK_FILE, type Deck, type Raw } from "./deck.ts";
import { revOf } from "./edit.ts";
import { stillsTaken } from "./stills.ts";
import { filesUsed } from "./uses.ts";
import { type Group, usesNow } from "./variants.ts";
import { onDisk } from "./webfile.ts";

export type Seen = {
  readonly revs: Readonly<Record<string, string>>;
  readonly files: Readonly<Record<string, string>>;
  readonly web: Readonly<Record<string, string>>;
  readonly stills: Readonly<Record<string, string>>;
};
export type Changed = { readonly file: string; readonly quiet: boolean };
export type Drawn = Seen & {
  readonly pages: readonly string[];
  readonly variants: Readonly<Record<string, Group>>;
  readonly frame: string;
};
export type Beside = {
  readonly groups: Readonly<Record<string, Group>>;
  readonly raws: ReadonlyMap<string, Raw>;
};

export function revsOf(root: string, files: readonly string[]): Record<string, string> {
  const uses = usesNow(root);
  return Object.fromEntries(files.map(file => [file, revOf(file, textAt(join(root, file)), uses)]));
}

export class Contents {
  private readonly known = new Map<string, { stamp: string; sha: string }>();

  constructor(private readonly root: string) {}

  of(path: string, stamp: string | undefined): string {
    if (stamp === undefined) return "";
    const known = this.known.get(path);
    if (known?.stamp === stamp) return known.sha;
    const at = join(this.root, path),
      sha = existsSync(at) ? sha1(readFileSync(at)) : "",
      now = stamps([at]).get(at);
    if (now !== stamp) return now ?? "";
    this.known.set(path, { stamp, sha });
    return sha;
  }
}

export class Drawing {
  static readonly none = new Drawing(
    { revs: {}, files: {}, web: {}, stills: {}, pages: [], variants: {}, frame: "" },
    new Map(),
    {},
  );

  private constructor(
    readonly drawn: Drawn,
    private readonly uses: ReadonlyMap<string, readonly string[]>,
    private readonly sources: Readonly<Record<string, string>>,
  ) {}

  static of(
    deck: Deck,
    { web, frame }: Info,
    revs: Readonly<Record<string, string>>,
    contentOf: (path: string) => string,
    { groups, raws }: Beside,
  ): Drawing {
    const shelf = onDisk(deck.root),
      pages = deck.pages.map(page => `pages/${page.file}`);
    const uses = new Map([
      [DECK_FILE, filesUsed(shelf, deck.raw)],
      ...deck.pages.map((page, k) => [pages[k]!, filesUsed(shelf, page.raw)] as const),
      ...[...raws].map(([file, raw]) => [file, filesUsed(shelf, raw)] as const),
    ]);
    const files = Object.fromEntries(
        [...new Set([...uses.values()].flat())].map(path => [path, contentOf(path)]),
      ),
      taken = stillsTaken(deck);
    return new Drawing(
      {
        revs,
        files,
        web: Object.fromEntries(Object.entries(web).map(([path, source]) => [path, sha1(source)])),
        stills: Object.fromEntries(Object.keys(web).map(path => [path, taken(path)])),
        pages,
        variants: groups,
        frame,
      },
      uses,
      web,
    );
  }

  changedSince(seen: Seen, nameOf: (file: string) => string): Changed[] {
    const { revs, files, stills } = this.drawn,
      known = new Map(Object.entries(seen.revs).map(([file, rev]) => [nameOf(file), rev]));
    const repainted = (path: string) =>
        seen.files[path] !== undefined && seen.files[path] !== files[path],
      shot = (path: string) =>
        seen.stills[path] !== undefined && seen.stills[path] !== stills[path];
    return Object.keys(revs).flatMap(file => {
      const loud =
        (seen.revs[file] ?? known.get(nameOf(file))) !== revs[file] ||
        !!this.uses.get(file)?.some(repainted);
      return loud || this.uses.get(file)?.some(shot) ? [{ file, quiet: !loud }] : [];
    });
  }

  webSince(seen: Seen): Record<string, string> {
    return Object.fromEntries(
      Object.entries(this.sources).filter(([path]) => seen.web[path] !== this.drawn.web[path]),
    );
  }
}
