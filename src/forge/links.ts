import { basename } from "node:path";
import { DeckError } from "../deck/error.ts";
import { DECK_FILE, type Deck, layersOf, loadDeck, type Page } from "./deck.ts";
import { linksIn, shown } from "./parcel.ts";
import { variantFiles } from "./variants.ts";
import { LINK } from "./web/link.ts";

const LISTED = 3;

export function spare(root: string): [file: string, page: Page][] {
  return variantFiles(root).flatMap((file): [string, Page][] => {
    try {
      return [[file, loadDeck(root, true, new Map(), [basename(file)]).pages[0]!]];
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      return [];
    }
  });
}

export function linkProblems(deck: Deck, langs: readonly string[] = deck.langs): string[] {
  const pages = [
    ...deck.pages.map((page): [string, Page] => [`pages/${page.file}`, page]),
    ...spare(deck.root),
  ];
  const placed = [
    ...layersOf(deck).flatMap(([, layer]) =>
      langs.map(lang => [DECK_FILE, layer.blocks.get(lang)!] as const),
    ),
    ...pages.flatMap(([file, page]) =>
      langs.map(lang => [file, page.sides.get(lang)!.blocks] as const),
    ),
  ];
  const dead = [
    ...new Set(
      placed.flatMap(([file, blocks]) =>
        linksIn(blocks)
          .filter(link => !LINK.test(link))
          .map(link => `${file} 里的链接 ${shown(link)}`),
      ),
    ),
  ];
  const said = dead
    .slice(0, LISTED)
    .map(
      which =>
        `${which} 在网页上点不开，只画成普通的字。链接要用 http://、https://、mailto:、tel: 或 # 开头`,
    );
  return dead.length > LISTED
    ? [
        ...said,
        `这样点不开的链接一共 ${dead.length} 个，上面列了 ${LISTED} 个。在 ${DECK_FILE} 和 pages/ 里搜 "href" 能找到其余的`,
      ]
    : said;
}
