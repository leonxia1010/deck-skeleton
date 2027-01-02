import type { Version } from "./config.ts";
import { DeckError } from "./error.ts";

export type Listing = Version & { id: string; count: number; body: string; same: string };
type Drawn = { count: number; keys: () => { body: string; whole: string } };

export function listVersions(
  versions: ReadonlyMap<string, Version>,
  draw: (version: Version) => Drawn,
): Listing[] {
  const out: Listing[] = [],
    seenBody = new Map<string, string>(),
    seenAll = new Map<string, string>();
  const first = (seen: Map<string, string>, key: string, vid: string) => {
    if (!seen.has(key)) seen.set(key, vid);
    return seen.get(key)!;
  };
  for (const [vid, v] of versions) {
    const { count, keys } = draw(v);
    if (!count)
      throw new DeckError(`版本 ${vid} 里一页都没有：所有页面都隐藏了，或标成了只给别的版本看`);
    const { body, whole } = keys();
    out.push({
      id: vid,
      name: v.name,
      audience: v.audience,
      notes: v.notes,
      count,
      body: first(seenBody, body, vid),
      same: first(seenAll, whole, vid),
    });
  }
  return out;
}
