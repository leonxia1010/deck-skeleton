import { exportName, outputName } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { snapshot } from "./archive.ts";
import { type Deck, loadDeck } from "./deck.ts";
import { cutOf } from "./flatten.ts";
import { requireImported } from "./import.ts";
import { snapshotOf, snapshotsOf, wholeMinute } from "./named.ts";
import { called, type Snapshot } from "./order.ts";
import { drawable, type Past } from "./past.ts";

export type Sent = { readonly at: Snapshot; readonly deck: Deck; readonly notes: string[] };

const inFile = ({ name = "", ts }: Snapshot): string =>
  name.replace(/[\\/:*?"<>|]/g, "-").replace(/^[. ]+|[. ]+$/g, "") ||
  wholeMinute(ts).replace(" ", "-").replace(":", "");
const folded = (name: string) => name.toLowerCase().toUpperCase().normalize();

function namesOf(deck: Deck): string[] {
  const { home, config, langs } = deck,
    files = [...config.versions.keys()].flatMap(vid =>
      [false, true].map(withNotes => cutOf(deck, { vid, withNotes }).file),
    );
  return files.flatMap(file => [
    outputName(home, config, file).slice(0, -".html".length),
    ...langs.map(lang => exportName(home, config, file, lang, "")),
  ]);
}

function namesNow(root: string): string[] {
  try {
    return namesOf(loadDeck(root, true, new Map(), []));
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return [];
  }
}

function filedApart(deck: Deck, at: Snapshot): Deck {
  const meets = (own: Deck, names: ReadonlySet<string>) =>
    namesOf(own).some(name => names.has(folded(name)));
  const taken = new Set([...namesOf(deck), ...namesNow(deck.home)].map(folded)),
    stem = outputName(deck.home, deck.config, "external").slice(0, -".html".length),
    filed = (label: string): Deck => {
      const own = { ...deck, config: { ...deck.config, output: `${stem}-${label}.html` } };
      return meets(own, taken) ? filed(`存档-${label}`) : own;
    };
  const others = snapshotsOf(deck.home).filter(({ id }) => id !== at.id),
    theirs = new Set(others.flatMap(other => namesOf(filed(inFile(other)))).map(folded)),
    own = filed(inFile(at));
  return meets(own, theirs) ? filed(`${inFile(at)}-${at.id.slice(0, 7)}`) : own;
}

export async function sentFrom(past: Past, root: string, said: string): Promise<Sent> {
  const at = snapshotOf(root, said),
    { deck, lent } = await past.laid(snapshot(root, at.id));
  await drawable("那一份用现在的骨架拼不出来", () => requireImported(deck));
  return {
    at,
    deck: filedApart(deck, at),
    notes: lent.length ? [`存档里没有 ${lent.join("、")}，用的是现在的`] : [],
  };
}

export function requireCut(
  { at, deck }: Pick<Sent, "at" | "deck">,
  version: string,
  lang?: string,
): void {
  if (!deck.config.versions.has(version))
    throw new DeckError(
      `${called(at)}没有叫 ${version} 的版本。有的是：${[...deck.config.versions.keys()].join("、")}`,
    );
  if (lang !== undefined && !deck.langs.includes(lang))
    throw new DeckError(`${called(at)}没有 ${lang} 这种语言。有的是：${deck.langs.join("、")}`);
}
