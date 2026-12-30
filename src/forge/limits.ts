import { DeckError } from "../deck/error.ts";
import { shown } from "./shown.ts";

export type Sized = readonly (readonly [path: string, size: number])[];
type Over = { what: string; most: string; fix: string };
type Doing = "打开" | "打包";

const MEGABYTE = 2 ** 20,
  WIDEST = 3,
  LISTED = `"":"${"0".repeat(40)}",`.length;
export const LONGEST_PATH = 1000,
  MOST_SAID = 32 * MEGABYTE,
  MOST_REFERRED = 1_000_000,
  MOST_ORIGINS = 20_000;
const MOST_FILES = 20_000,
  MOST_BYTES = 2 ** 30,
  MOST_LISTING =
    Math.ceil((MOST_FILES * (LONGEST_PATH * WIDEST + LISTED) + MOST_SAID + MEGABYTE) / MEGABYTE) *
    MEGABYTE,
  MOST_VALUES = 8_000_000,
  MOST_LEVELS = 200,
  MOST_PAGES = 3000,
  MOST_TEXT = 8 * MEGABYTE,
  MOST_TEXTS = 64 * MEGABYTE,
  MOST_WEB = 128 * MEGABYTE;
const TEXT = /^(pages\/.*|deck\.forge|deck\.json)$/s,
  WEB = /\.(html?|css|js|svg)$/i,
  LONG_TEXTS_FIX = "把稿子拆成几份，或者删掉用不着的页",
  UNUSED = "删掉 assets/ 里用不着的";
const inMegabytes = (bytes: number) => `${bytes / MEGABYTE} MB`;
const total = (files: Sized) => files.reduce((sum, [, size]) => sum + size, 0);

const longText = (path: string): Over => ({
    what: `的 ${shown(path)} 太大`,
    most: `这样的文件一个最多 ${inMegabytes(MOST_TEXT)}`,
    fix: "删掉里面用不着的，或者拆成几页",
  }),
  LONG_TEXTS: Over = {
    what: "的页太多",
    most: `最多 ${MOST_PAGES} 页，加起来最多 ${inMegabytes(MOST_TEXTS)}`,
    fix: LONG_TEXTS_FIX,
  },
  CROWDED_TEXTS: Over = {
    what: "的页太大",
    most: `所有页加起来最多 ${MOST_VALUES / 2e4} 万项内容，一个数、一段字都算一项`,
    fix: LONG_TEXTS_FIX,
  },
  LONG_WEB: Over = {
    what: "的网页太大",
    most: `assets/ 里的 HTML、CSS、JS 和 SVG 加起来最多 ${inMegabytes(MOST_WEB)}`,
    fix: "把写在里面的图和视频拿出来，单独放进 assets/",
  },
  TANGLED_WEB: Over = {
    what: "的网页引文件引得太多",
    most: `所有网页加起来最多引 ${MOST_REFERRED / 1e4} 万处`,
    fix: "删掉用不着的网页",
  };

function overIn(files: Sized): Over | null {
  const texts = files.filter(([path]) => TEXT.test(path)),
    long = texts.find(([, size]) => size > MOST_TEXT);
  if (long) return longText(long[0]);
  if (texts.length > MOST_PAGES || total(texts) > MOST_TEXTS) return LONG_TEXTS;
  return total(files.filter(([path]) => WEB.test(path))) > MOST_WEB ? LONG_WEB : null;
}

const huge: Readonly<Record<Doing, string>> = {
  打开: `这个文件里的东西太多，没打开。最多 ${MOST_FILES} 个文件，拆开最多 1 GB。让对方${UNUSED}，再打包一次`,
  打包: `这份稿子太大，没打包。最多 ${MOST_FILES} 个文件，加起来最多 1 GB。${UNUSED}，再打包`,
};

const refusal = ({ what, most, fix }: Over, doing: Doing) =>
  new DeckError(
    doing === "打开"
      ? `这个文件里${what}，没打开。${most}。让对方${fix}，再打包一次`
      : `这份稿子里${what}，没打包。${most}。${fix}，再打包`,
  );

export const tangled = (): DeckError => refusal(TANGLED_WEB, "打开");

export function mustFit(files: Sized, doing: Doing): void {
  if (files.length > MOST_FILES || total(files) > MOST_BYTES) throw new DeckError(huge[doing]);
  const over = overIn(files);
  if (over) throw refusal(over, doing);
}

function weighed(words: string): { levels: number; values: number } {
  let level = 0,
    levels = 0,
    values = 0,
    quoted = false;
  for (let k = 0; k < words.length; k++) {
    const c = words.charCodeAt(k);
    if (quoted) {
      if (c === 92) k++;
      else if (c === 34) quoted = false;
    } else if (c === 34) quoted = true;
    else if (c === 44) values++;
    else if (c === 91 || c === 123) {
      values++;
      levels = Math.max(levels, ++level);
    } else if (c === 93 || c === 125) level--;
  }
  return { levels, values };
}

export const tooDeep = (words: string): boolean => weighed(words).levels > MOST_LEVELS;

export function mustRead(texts: Readonly<Record<string, string>>, doing: Doing): void {
  const values = Object.values(texts).reduce((sum, words) => sum + weighed(words).values, 0);
  if (values > MOST_VALUES / 2) throw refusal(CROWDED_TEXTS, doing);
}

const longListing = () =>
  new DeckError(
    `这个文件的清单太大，没打开。清单里是文件名和批注，最多 ${inMegabytes(MOST_LISTING)}、${MOST_VALUES / 1e4} 万项。让对方删掉用不着的文件和批注，再打包一次`,
  );

export function listingFits(size: number): void {
  if (size > MOST_LISTING) throw longListing();
}
export function listingReadable(words: string): void {
  if (weighed(words).values > MOST_VALUES) throw longListing();
}
