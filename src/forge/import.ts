import type { Element } from "@xmldom/xmldom";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keepIn, linkedOut, linkLine, readIn } from "../deck/assets.ts";
import { DeckError, plainMessage } from "../deck/error.ts";
import { checkOutput, type Output, writeOutput } from "../deck/output.ts";
import { textAt } from "../deck/read.ts";
import {
  type Convert,
  type Kept,
  type Layer as Read,
  type LayerImage,
  nonVisual as labelOf,
  readPart,
  type Slot,
  WEB_IMAGES,
} from "../pptx/layer.ts";
import { core, firstMaster, nonVisual, shapeId, swapOn, topShapes } from "../pptx/masters.ts";
import { EMU_PER_PT, find } from "../pptx/oxml.ts";
import { type PartName, REL } from "../pptx/package.ts";
import type { Layout, Presentation } from "../pptx/presentation.ts";
import { ForgeError } from "../pptx/schema.ts";
import { openTemplate, slimTemplate, type Template } from "../pptx/template.ts";
import {
  type ColorMap,
  readTheme,
  SCHEME_COLORS,
  scriptFace,
  type Theme,
  THEME_FONTS,
  type Typefaces,
} from "../pptx/theme.ts";
import {
  type Compared,
  compareTemplate,
  findOffice,
  LONG_WAIT,
  secondsFor,
  spoken,
} from "./compare.ts";
import {
  CONFIG_FILE,
  DECK_FILE,
  type Deck,
  type From,
  type Json,
  type Layer,
  layersOf,
  loadDeck,
  type Page,
  type Raw,
  save,
} from "./deck.ts";
import { formatForge } from "./format.ts";
import { CONVERTED, converting, type Pictures } from "./pictures.ts";
import { pageOf, variantFiles, variantIn } from "./variants.ts";

const NEEDED = "母版、版式和它们用的图、字体";
const LEFT_OUT = "原稿的页、只有页用到的图、备注、作者这类信息";

type Say = (line: string) => void;
type Piece = {
  name: string | null;
  from: From | null;
  alias: string | null;
  colorMap: ColorMap | null;
  repainted: boolean;
  bg: string | null;
  bgImage: string | null;
  master: boolean;
  blocks: Raw[];
  kept: Kept[];
  warnings: string[];
  images: Map<string, LayerImage>;
  pageNumber: Slot | null;
};
export type Imported = {
  notes: number;
  compare(onPages?: ReadonlySet<string> | null): Promise<void>;
};
type Change = {
  label: string;
  gone: number;
  added: number;
  mine: string[];
  piece: Piece | undefined;
  dropped: boolean;
  fresh: boolean;
};

const isRaw = (v: Json | undefined): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const fromTemplate = (b: Json) => isRaw(b) && (b.from !== undefined || b.keep !== undefined);
const ONE_BY_ONE = 10;
const STOPPABLE = "不想等就按 Ctrl+C 停掉，稿子不受影响";
const round = (value: number) => Math.round(value * 100) / 100;
const refOf = (name: string, nth: number): From => (nth === 1 ? name : { name, nth });
export const refKey = (from: From) =>
  JSON.stringify(typeof from === "string" ? [from, 1] : [from.name, from.nth]);
const SCRIPTS: readonly (readonly [RegExp, string])[] = [
  [/^zh[-_](tw|hk|mo|hant)/i, "Hant"],
  [/^zh/i, "Hans"],
  [/^ja/i, "Jpan"],
  [/^ko/i, "Hang"],
];

function textDefaults(presentation: Presentation): string[] {
  const styles = find(
    presentation.pkg.xml(firstMaster(presentation)).documentElement!,
    "p:txStyles",
  );
  const sources: [string, Element | undefined][] = [
    ["母版的普通文字样式", styles && find(styles, "p:otherStyle")],
    ["文稿的默认文字样式", find(presentation.root, "p:defaultTextStyle")],
  ];
  return sources.flatMap(([label, list]) => {
    const level = list && find(list, "a:lvl1pPr");
    const run = level && find(level, "a:defRPr");
    if (!run) return [];
    const fill = find(run, "a:solidFill");
    const color = fill && find(fill, "a:schemeClr")?.getAttribute("val");
    const [latin, ea] = (["a:latin", "a:ea"] as const).map(
      tag => find(run, tag)?.getAttribute("typeface") ?? "+mn",
    );
    const odd = [
      (run.getAttribute("sz") ?? "1800") !== "1800"
        ? `字号 ${Number(run.getAttribute("sz")) / 100}pt`
        : "",
      fill && color !== "tx1" ? "颜色不是 #tx1" : "",
      !latin!.startsWith("+mn") || !ea!.startsWith("+mn") ? "字体不是正文主题字体" : "",
    ].filter(Boolean);
    return odd.length
      ? [
          `模板${label}是${odd.join("、")}，网页按 18pt、#tx1、正文主题字体画。块没写字号、颜色、字体时两边会不一样：在 ${DECK_FILE} 的 st 里写明`,
        ]
      : [];
  });
}

export function themeOf(
  presentation: Presentation,
  langs: readonly string[],
  master?: PartName,
): Theme {
  const theme = readTheme(presentation.pkg, presentation.part, master);
  const script = langs.flatMap(lang =>
    SCRIPTS.filter(([pattern]) => pattern.test(lang)).map(([, name]) => name),
  )[0];
  const fonts = THEME_FONTS.flatMap(name => {
    const own: Typefaces = theme.fonts[name] ?? {};
    const ea =
      own.ea ||
      (script ? scriptFace(presentation.pkg, presentation.part, name, script, master) : undefined);
    const faces = { ...own, ...(ea ? { ea } : {}) };
    return Object.keys(faces).length ? [[name, faces] as const] : [];
  });
  return { colors: theme.colors, fonts: Object.fromEntries(fonts) };
}

const markOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const fingerprint = (path: string) => markOf(readFileSync(path));
const inside = (root: string, path: string) =>
  !relative(realpathSync(root), realpathSync(path)).startsWith("..");
export const sizeText = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const ownFile = (path: string): Output => ({ path: realpathSync(path), given: false });

export function templateOf(root: string, template: string): string {
  const path = resolve(root, template);
  readIn(root, path);
  if (!existsSync(path) || !statSync(path).isFile())
    throw new DeckError(`deck.json 的 pptx.template 指的文件不存在：${template}`);
  return realpathSync(path);
}

export class NotImported extends DeckError {}

export function requireImported(deck: Deck): void {
  const template = deck.config.pptx.template;
  if (template && deck.imported === null)
    throw new NotImported(
      `deck.json 写了模板 ${template}，还没导入。先跑：bun skeleton/cli.js import-template ${template}`,
    );
}

export function drift(deck: Deck): string | null {
  const template = deck.config.pptx.template;
  if (!template || deck.imported === null) return null;
  const path = resolve(deck.root, template);
  if (linkedOut(deck.root, path))
    return `模板文件 ${linkLine(deck.root, path)}。网页照样拼，转 PPTX 要把文件本身放进稿子`;
  if (!existsSync(path)) return `模板文件 ${template} 不在了。网页照样拼，转 PPTX 要用它`;
  if (fingerprint(path) !== deck.imported)
    return `模板文件 ${template} 和上次导入时不一样。稿子没变；要用新模板，跑 bun skeleton/cli.js import-template ${template} --replace`;
  return null;
}

export function keptLine(deck: Deck): string | null {
  const kept = layersOf(deck).flatMap(([where, layer]) =>
    (layer.blocks.get(deck.langs[0]!) ?? [])
      .filter(b => b.keep !== undefined)
      .map(
        b =>
          `${layerName(where)}的「${typeof b.name === "string" && b.name ? b.name : `原件 ${b.keep}`}」`,
      ),
  );
  return kept.length
    ? `原件 ${kept.length} 个：${kept.join("、")}。PPTX 里原样保留，网页上是带名字的虚线框；只能删，不能挪、不能改`
    : null;
}

function layerName(where: string): string {
  const name = where.slice(`${DECK_FILE} 的 `.length);
  return name === "master" ? "母版" : `版式「${name.slice("layouts.".length)}」`;
}

function open(path: string, given: string, convert?: Convert): Template {
  try {
    return openTemplate(path, convert);
  } catch (error) {
    if (error instanceof ForgeError) throw new DeckError(`打不开模板 ${given}：${error.message}`);
    throw error;
  }
}

export function listed(presentation: Presentation): [Layout, From][] {
  const count = new Map<string, number>();
  return presentation.layouts().map(layout => {
    count.set(layout.name, (count.get(layout.name) ?? 0) + 1);
    return [layout, refOf(layout.name, count.get(layout.name)!)];
  });
}

function piece(read: Read, name: string | null, master: boolean, from: From | null = null): Piece {
  return {
    name,
    from,
    alias: null,
    colorMap: null,
    repainted: false,
    bg: read.bg,
    bgImage: read.bgImage,
    master,
    blocks: read.blocks as Raw[],
    kept: [...read.kept],
    warnings: [...read.warnings],
    images: new Map(read.images),
    pageNumber: read.pageNumber,
  };
}

function fixedNames(
  presentation: Presentation,
  master: PartName,
  usual: Read,
  swapped: Read,
): string[] {
  const names = new Map(
    topShapes(presentation.pkg.xml(master).documentElement!).map(shape => [
      shapeId(shape),
      labelOf(core(shape)).name || "没有名字的形状",
    ]),
  );
  return [
    ...new Set(
      usual.blocks.flatMap((block, k) =>
        isDeepStrictEqual(block, swapped.blocks[k]) ? [] : [names.get(block.from as number)!],
      ),
    ),
  ];
}

function layoutPiece(
  presentation: Presentation,
  layout: Layout,
  from: From,
  theme: Theme,
  mapped = true,
): Piece {
  const where = `模板版式「${layout.name}」${typeof from === "string" ? "" : `（同名的第 ${from.nth} 个）`}`;
  const own = presentation.pkg.related(layout.part, REL.slideMaster)[0]!;
  const showsMaster =
    presentation.pkg.xml(layout.part).documentElement!.getAttribute("showMasterSp") !== "0";
  const swap = mapped ? swapOn(presentation, layout.part) : null,
    on = mapped ? layout.part : own,
    first = own === firstMaster(presentation);
  const read = readPart(presentation, layout.part, where, theme, on);
  const out = piece(read, layout.name, first && showsMaster, from);
  if (swap && Object.keys(swap.map).length) out.colorMap = swap.map;
  if (swap?.lost.length)
    out.warnings.push(
      `${where}把主题色 ${swap.lost.map(name => `#${name}`).join("、")} 换成了母版没有的颜色，稿子里写不出来。在这个版式和用它的页上，自己加的块别用${swap.lost.length > 1 ? "这几个颜色" : "这个颜色"}：网页和 PPTX 会不一样`,
    );
  if (first && !swap) return out;
  const parent = readPart(
    presentation,
    own,
    first ? "模板母版" : `${where}所在的另一个母版`,
    theme,
    on,
  );
  if (first) {
    const usual = readPart(presentation, own, "模板母版", theme),
      fixed = showsMaster ? fixedNames(presentation, own, usual, parent) : [];
    out.repainted = read.bg === null && read.bgImage === null && parent.bg !== usual.bg;
    if (out.repainted) out.bg = parent.bg;
    if (fixed.length)
      out.warnings.push(
        `${where}把主题色换了用法（多半是深浅对调）。母版上的${fixed.map(name => `「${name}」`).join("、")}是定死的颜色，在这个版式上不跟着换`,
      );
    return out;
  }
  out.repainted = swap !== null;
  const ground = read.bg !== null || read.bgImage !== null ? read : parent;
  out.bg = ground.bg;
  out.bgImage = ground.bgImage;
  if (ground === parent && parent.bgImage !== null)
    out.images.set(parent.bgImage, parent.images.get(parent.bgImage)!);
  if (!showsMaster) return out;
  out.blocks = [...(parent.blocks as Raw[]).filter(b => b.keep === undefined), ...out.blocks];
  out.warnings = [
    ...parent.warnings,
    ...parent.kept.map(k => `${where}所在的另一个母版上的「${k.name}」是${k.why}，没搬`),
    ...out.warnings,
  ];
  for (const [key, image] of parent.images) out.images.set(key, image);
  return out;
}

function bareIds(blocks: Json): Json {
  return Array.isArray(blocks)
    ? blocks.map(b =>
        isRaw(b)
          ? Object.fromEntries(
              Object.entries(b)
                .filter(([k]) => k !== "id")
                .map(([k, v]) => [k, k === "group" ? bareIds(v) : v]),
            )
          : b,
      )
    : blocks;
}

export const withoutOriginals = <T extends Raw>(blocks: readonly T[]): T[] =>
  blocks.map(
    ({ vector: _, ...b }) =>
      (Array.isArray(b.group)
        ? { ...b, group: withoutOriginals(b.group as Raw[]) }
        : b) as Raw as T,
  );

export function untouched(deck: Deck, template: string): string[] {
  const { presentation } = openTemplate(template, converting(deck.root, deck.converted));
  const theme = themeOf(presentation, deck.langs);
  const slots = new Map(
    listed(presentation)
      .filter(([layout]) =>
        topShapes(presentation.pkg.xml(layout.part).documentElement!).every(
          shape => nonVisual(shape).hidden,
        ),
      )
      .map(([layout, from]) => [
        refKey(from),
        [true, ...(swapOn(presentation, layout.part) ? [false] : [])]
          .map(mapped => layoutPiece(presentation, layout, from, theme, mapped))
          .filter(p => !p.repainted),
      ]),
  );
  const same = (layer: Layer, p: Piece) =>
    isDeepStrictEqual(
      [
        layer.colorMap,
        layer.bg,
        layer.bgImage,
        layer.master,
        ...deck.langs.map(l => bareIds(layer.blocks.get(l)! as Raw[])),
      ],
      [p.colorMap, p.bg, p.bgImage, p.master, ...deck.langs.map(() => bareIds(p.blocks))],
    );
  const onDisk = (p: Piece) => [...p.images].every(([key, image]) => holds(deck.root, key, image));
  return [...deck.layouts].flatMap(([name, layer]) =>
    layer.from && slots.get(refKey(layer.from))?.some(p => same(layer, p) && onDisk(p))
      ? [name]
      : [],
  );
}

function holds(root: string, key: string, { bytes }: LayerImage): boolean {
  try {
    return readFileSync(join(root, ...key.split("/"))).equals(Buffer.from(bytes));
  } catch {
    return false;
  }
}

function pagesBeside(root: string): Page[] {
  return variantFiles(root).flatMap(file => {
    try {
      return loadDeck(root, true, new Map(), [basename(file)]).pages.map(page => ({
        ...page,
        name: pageOf(file),
      }));
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      return [];
    }
  });
}

function takenIds(deck: Deck): Set<string> {
  const out = new Set<string>();
  const visit = (list: readonly Raw[]) =>
    list.forEach(b => {
      if (fromTemplate(b)) return;
      if (typeof b.id === "string") out.add(b.id);
      if (Array.isArray(b.group)) visit(b.group as Raw[]);
    });
  for (const [, layer] of layersOf(deck)) for (const list of layer.blocks.values()) visit(list);
  for (const page of deck.pages) for (const side of page.sides.values()) visit(side.blocks);
  return out;
}

function named(pieces: Piece[], taken: Set<string>): void {
  pieces
    .filter(p => p.name === null || p.blocks.length)
    .forEach((p, k) => {
      const prefix = p.name === null ? "m" : `l${k}_`;
      let n = 0;
      const stamp = (block: Raw): Raw => {
        let id: string;
        do id = `${prefix}${++n}`;
        while (taken.has(id));
        taken.add(id);
        return {
          id,
          ...block,
          ...(Array.isArray(block.group) ? { group: (block.group as Raw[]).map(stamp) } : {}),
        };
      };
      p.blocks = p.blocks.map(stamp);
    });
}

function merged(
  old: Json | undefined,
  fresh: Piece | undefined,
  langs: readonly string[],
  change: Change,
): Raw {
  const before = isRaw(old) ? old : {};
  const out: Raw = {};
  const from = fresh ? (fresh.from ?? undefined) : before.from;
  if (from !== undefined) out.from = from;
  const colorMap = fresh ? fresh.colorMap : (before.color_map ?? null);
  if (colorMap !== null) out.color_map = colorMap;
  const bg = fresh ? fresh.bg : before.bg_color;
  if (typeof bg === "string") out.bg_color = bg;
  const image = fresh ? fresh.bgImage : before.bg_image;
  if (typeof image === "string") out.bg_image = image;
  const master = fresh ? fresh.master : before.master !== false;
  if (fresh?.name !== null && !master) out.master = false;
  for (const lang of langs) {
    const list = Array.isArray(before[lang]) ? (before[lang] as Raw[]) : [];
    const mine = list.filter(b => !fromTemplate(b));
    if (lang === langs[0]) {
      change.gone = list.length - mine.length;
      change.mine = mine.map(b => String(b.id ?? "?"));
    }
    out[lang] = [...(fresh?.blocks ?? []).map(b => ({ ...b })), ...mine];
  }
  change.added = fresh?.blocks.length ?? 0;
  return out;
}

function ordered(old: readonly string[], layouts: readonly Piece[]): string[] {
  const names = [...old],
    key = new Map(layouts.map(p => [p.name!, refKey(p.from!)]));
  layouts.forEach((p, k) => {
    if (names.includes(p.name!)) return;
    const before = layouts[k - 1],
      next = layouts.find(q => names.includes(q.name!));
    let at = before
      ? names.indexOf(before.name!) + 1
      : next
        ? names.indexOf(next.name!)
        : names.length;
    while (before && at < names.length && key.get(names[at]!) === refKey(before.from!)) at++;
    names.splice(at, 0, p.name!);
  });
  return names;
}

function rename(layouts: readonly Piece[], deck: Deck): Piece[] {
  const before = new Map<string, string[]>();
  for (const [name, layer] of deck.layouts)
    if (layer.from !== null)
      before.set(refKey(layer.from), [...(before.get(refKey(layer.from)) ?? []), name]);
  const twins: Piece[] = [];
  const taken = new Set(deck.layouts.keys());
  for (const p of layouts) {
    const old = before.get(refKey(p.from!));
    if (old) {
      p.name = old[0]!;
      twins.push(...old.slice(1).map(name => ({ ...p, name, warnings: [] })));
      continue;
    }
    const base = p.name!;
    let number = Math.max(2, typeof p.from === "string" ? 2 : p.from!.nth);
    let name = base;
    while (taken.has(name)) name = `${base} ${number++}`;
    taken.add(name);
    if (name !== base) p.alias = base;
    p.name = name;
  }
  return [...layouts, ...twins];
}

function mapping(deck: Deck): Map<string, string> {
  const px = deck.config.pptx;
  const out = new Map<string, string>();
  for (const page of deck.pages) {
    const name = px.layouts.get(page.name) || px.layout;
    if (name) out.set(page.file, name);
  }
  return out;
}

function hasContent(deck: Deck): boolean {
  return deck.pages.some(p => [...p.sides.values()].some(side => side.blocks.length > 0));
}

const called = ({ name, file }: Page) =>
  variantIn(file) ? `${name} 的方案 ${variantIn(file)!.n}` : name;

const moving = (blocks: number) => (blocks ? `搬了 ${blocks} 块` : "没有要搬的块");

function slotText(label: string, slot: Slot): string {
  return `${label}里在 [${slot.bbox!.join(", ")}]${slot.size ? `，${slot.size}pt` : ""}`;
}

function turned(name: string, before: Json | undefined, now: Raw, deck: Deck): string[] {
  const pages = deck.pages.filter(page => page.layout === name).map(called);
  if (
    !isRaw(before) ||
    !pages.length ||
    isDeepStrictEqual(before.color_map ?? null, now.color_map ?? null)
  )
    return [];
  return [
    `版式「${name}」的主题色换了用法（多半是深浅对调），用它的页跟着变：${pages.join("、")}。写主题色名字的块会变，写死颜色的块不变，逐页看一遍`,
  ];
}

export function readLayers(
  presentation: Presentation,
  langs: readonly string[],
): { theme: Theme; master: Piece; layouts: Piece[] } {
  const theme = themeOf(presentation, langs);
  return {
    theme,
    master: piece(readPart(presentation, firstMaster(presentation), "模板母版", theme), null, true),
    layouts: listed(presentation).map(([layout, from]) =>
      layoutPiece(presentation, layout, from, theme),
    ),
  };
}

export async function importTemplate(
  root: string,
  given: string,
  replace: boolean,
  pictures: Pictures,
  print: Say = line => console.log(line),
  ownCopy = false,
): Promise<Imported> {
  const say: Say = line => print(line.replace(/\s*\n\s*/g, " "));
  const own = loadDeck(root, true),
    deck: Deck = { ...own, pages: [...own.pages, ...pagesBeside(root)] };
  const path = resolve(process.cwd(), given);
  readIn(root, path);
  if (!existsSync(path) || !statSync(path).isFile())
    throw new DeckError(`找不到模板文件：${given}`);
  const { presentation, macros, dropped } = open(path, given, pictures.convert);
  const whole = readFileSync(path),
    slim = slimTemplate(path),
    stored = ownCopy ? slim : whole,
    mark = markOf(stored),
    spare = whole.length - slim.length;
  const [width, height] = presentation.slideSize().map(size => round(size / EMU_PER_PT)) as [
    number,
    number,
  ];
  if ((width !== deck.width || height !== deck.height) && hasContent(deck)) {
    throw new DeckError(
      `模板的画布是 ${width}×${height}，稿子是 ${deck.width}×${deck.height}，稿子里已经有页面。不自动缩放：换一份同样大小的模板，或者先把 ${DECK_FILE} 的 width、height 改成模板的，再挪页面上的块`,
    );
  }
  let read = readLayers(presentation, deck.langs);
  if (await pictures.draw(say)) read = readLayers(presentation, deck.langs);
  const { theme, master } = read;
  const pages = mapping(deck);
  const used = new Set([
    ...deck.pages.flatMap(p => (p.layout ? [p.layout] : [])),
    ...pages.values(),
  ]);
  const layouts = rename(read.layouts, deck);
  const all = [master, ...layouts];
  named(all, takenIds(deck));
  const raw = deck.raw;
  const oldLayouts = isRaw(raw.layouts) ? raw.layouts : {};
  const changes: Change[] = [];
  const change = (label: string, piece: Piece | undefined): Change => {
    const c: Change = { label, gone: 0, added: 0, mine: [], piece, dropped: false, fresh: false };
    changes.push(c);
    return c;
  };
  const nextMaster = merged(raw.master, master, deck.langs, change("母版", master));
  const nextLayouts: Raw = {};
  for (const name of ordered(Object.keys(oldLayouts), layouts)) {
    const fresh = layouts.find(l => l.name === name),
      old = oldLayouts[name];
    const c = change(`版式「${name}」`, fresh);
    const layer = merged(old, fresh, deck.langs, c);
    c.fresh = old === undefined;
    const moved = c.gone > 0 || (isRaw(old) && (old.from ?? null) !== null);
    const empty =
      deck.langs.every(l => !(layer[l] as Raw[]).length) &&
      layer.bg_color === undefined &&
      layer.bg_image === undefined &&
      layer.master === undefined;
    if (fresh || !empty || !moved || used.has(name)) nextLayouts[name] = layer;
    else c.dropped = true;
  }
  const again = deck.imported !== null;
  const turning = again
    ? Object.entries(nextLayouts).flatMap(([name, layer]) =>
        turned(name, oldLayouts[name], layer as Raw, deck),
      )
    : [];
  if (again && !replace) {
    say(
      `${DECK_FILE} 已经导入过模板。这次的模板${[markOf(slim), markOf(whole)].includes(deck.imported!) ? "和上次一样" : "和上次不一样"}。加 --replace 会这样换：`,
    );
    for (const c of changes)
      if (c.piece || c.dropped || c.gone)
        say(
          `  ${c.label}：${c.fresh ? "新加，" : ""}${c.gone ? `换掉来自模板的 ${c.gone} 块，` : ""}${c.piece ? (c.fresh ? (c.added ? `搬 ${c.added} 块` : "没有要搬的块") : c.added || c.gone ? `换上 ${c.added} 块` : "没有要换的块") : c.dropped ? "新模板里没有，这个版式拿掉" : "新模板里没有，不换上新的"}${c.mine.length ? `；留下自己加的 ${c.mine.length} 块（${c.mine.join("、")}）` : ""}`,
        );
    say("  主题色、主题字体、画布照新模板改");
    for (const line of turning) say(`  ${line}`);
    say("没写任何文件。确认要换，加 --replace 再跑一次");
    return { notes: 0, compare: async () => {} };
  }
  keepIn(root, [
    ...all.flatMap(piece => [...piece.images.keys()]),
    CONFIG_FILE,
    DECK_FILE,
    ...[...pages.keys()].map(file => `pages/${file}`),
  ]);
  for (const piece of all)
    for (const [key, image] of piece.images) {
      if (holds(root, key, image)) continue;
      const file = join(root, ...key.split("/"));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, image.bytes);
    }
  if (!whole.equals(stored)) writeOutput(ownFile(path), stored);
  raw.imported = mark;
  raw.converted = [...CONVERTED];
  raw.width = width;
  raw.height = height;
  raw.theme = {
    colors: Object.fromEntries(
      SCHEME_COLORS.flatMap(name => (theme.colors[name] ? [[name, `#${theme.colors[name]}`]] : [])),
    ),
    fonts: theme.fonts as Raw,
  };
  raw.master = nextMaster;
  if (Object.keys(nextLayouts).length) raw.layouts = nextLayouts;
  else delete raw.layouts;
  const moved: Page[] = [],
    missing: Page[] = [];
  for (const page of deck.pages) {
    const name = pages.get(page.file);
    if (!name || page.raw.layout !== undefined) continue;
    if (nextLayouts[name] === undefined) missing.push(page);
    else {
      page.raw.layout = name;
      moved.push(page);
    }
  }
  const json = JSON.parse(textAt(join(root, CONFIG_FILE))) as Raw;
  const before = JSON.stringify(json);
  const px: Raw = isRaw(json.pptx) ? json.pptx : {};
  const hadLayouts = px.layout !== undefined || px.layouts !== undefined;
  delete px.layout;
  delete px.layouts;
  const shell = relative(root, path).split(sep).join("/");
  px.template = shell;
  json.pptx = px;
  if (JSON.stringify(json) !== before) writeFileSync(join(root, CONFIG_FILE), formatForge(json));
  save(deck, [DECK_FILE, ...moved.map(p => `pages/${p.file}`)]);
  report(
    given,
    width,
    height,
    theme,
    all,
    changes,
    again,
    moved,
    missing.map(p => `${called(p)}（${pages.get(p.file)}）`),
    hadLayouts,
    say,
  );
  for (const line of [...turning, ...dropped, ...textDefaults(presentation)]) say(`注意，${line}`);
  if (spare > 0 && ownCopy)
    say(
      `${given} 从 ${sizeText(whole.length)} 变成了 ${sizeText(slim.length)}。只留了转 PPTX 用得到的${NEEDED}，没留${LEFT_OUT}。整份原稿请自己留好`,
    );
  else if (spare > 0 && inside(root, path))
    say(
      `${given} 里有 ${sizeText(spare)} 是转 PPTX 用不到的：${LEFT_OUT}。文件没动。要去掉，跑 bun skeleton/cli.js slim-template`,
    );
  if (macros) say(`${given} 里有宏（能自动运行的小程序）。宏没搬进稿子，转出的 PPTX 里也没有`);
  const masters = presentation.pkg.related(presentation.part, REL.slideMaster).length;
  return {
    notes: all.reduce(
      (sum, { warnings, kept }) => sum + warnings.length + kept.length,
      dropped.length + (macros ? 1 : 0),
    ),
    compare: (onPages = null) => compare(path, root, layouts, masters, onPages, say),
  };
}

async function compare(
  template: string,
  root: string,
  layouts: readonly Piece[],
  masters: number,
  onPages: ReadonlySet<string> | null,
  say: Say,
): Promise<void> {
  const names = new Set(
    layouts.filter(({ from }) => !onPages || onPages.has(refKey(from!))).map(({ name }) => name!),
  );
  if (!names.size) return;
  const office = findOffice();
  if (!office)
    return say("没和原模板对照过：这台电脑上没有 LibreOffice。装了以后再导入一次就会对照");
  const wait = secondsFor(names.size, masters);
  say(
    `正在和原模板对照${onPages ? "页面用到的" : ""} ${names.size} 个版式，大约要 ${spoken(wait)}…${wait > LONG_WAIT ? STOPPABLE : ""}`,
  );
  try {
    compared(await compareTemplate(template, root, office, names), say);
  } catch (error) {
    say(
      `没和原模板对照过：${plainMessage(error) ?? `对照时出错了（${error instanceof Error ? error.message : String(error)}）`}`,
    );
  }
}

function compared(all: readonly Compared[], say: Say): void {
  const missing = all.flatMap(found => ("why" in found ? [found] : [])),
    drawn = all.flatMap(found => ("why" in found ? [] : [found]));
  if (!drawn.length) return say(`没和原模板对照过：LibreOffice 没出图（${missing[0]!.why}）`);
  const named = drawn
    .filter(found => found.image !== null)
    .sort((a, b) => b.thick - a.thick || b.patch - a.patch);
  say(
    `和原模板对照过：${drawn.length} 个版式，${named.length ? `${named.length} 个画出来不一样，差得多的排前面：` : "都对得上"}`,
  );
  for (const { name, image } of named) say(`　版式「${name}」：看 ${image}`);
  if (missing.length > ONE_BY_ONE)
    say(`　另有 ${missing.length} 个版式没对照过：LibreOffice 没出图（${missing[0]!.why}）`);
  else
    for (const { name, why } of missing)
      say(`　版式「${name}」没对照过：LibreOffice 没出图（${why}）`);
}

export function slimDeck(
  root: string,
  replace: boolean,
  print: Say = line => console.log(line),
): void {
  const deck = loadDeck(root, true),
    given = deck.config.pptx.template;
  if (!given) throw new DeckError("这份稿子没有用 PPT 模板，没有要去掉的东西");
  requireImported(deck);
  const path = templateOf(root, given);
  if (!inside(root, path))
    throw new DeckError(`模板文件 ${given} 不在稿子目录里，不改它。它不占稿子的地方`);
  const { dropped } = open(path, given),
    whole = readFileSync(path),
    slim = slimTemplate(path);
  if (slim.length >= whole.length) return print(`${given} 里没有多余的东西，没改文件`);
  print(
    `${given} 现在 ${sizeText(whole.length)}。转 PPTX 用得到的只有${NEEDED}，共 ${sizeText(slim.length)}。能省 ${sizeText(whole.length - slim.length)}，转出的 PPTX 不变`,
  );
  print(`会去掉${LEFT_OUT}。整份原稿请自己留好`);
  for (const line of dropped) print(`注意，${line}`);
  if (!replace) return print("没写任何文件。要去掉，加 --replace 再跑一次");
  checkOutput(ownFile(path));
  const own = join(root, DECK_FILE),
    before = readFileSync(own);
  if (deck.imported === markOf(whole)) {
    deck.raw.imported = markOf(slim);
    save(deck, [DECK_FILE]);
  }
  try {
    writeOutput(ownFile(path), slim);
  } catch (e) {
    if (!readFileSync(own).equals(before)) writeFileSync(own, before);
    throw e;
  }
  print(`改好了：${given}`);
}

function report(
  given: string,
  width: number,
  height: number,
  theme: Theme,
  all: Piece[],
  changes: Change[],
  again: boolean,
  moved: Page[],
  missing: string[],
  hadLayouts: boolean,
  say: Say,
): void {
  say(
    `${again ? "重新导入了" : "已导入"}模板 ${given}：画布 ${width}×${height}，主题色 ${Object.keys(theme.colors).length} 个和主题字体抄进了 ${DECK_FILE}`,
  );
  const faces = (name: "major" | "minor") =>
    `西文 ${theme.fonts[name]?.latin || "（没写）"}、东亚文字 ${theme.fonts[name]?.ea || "（没写）"}`;
  say(
    `主题字体：标题 ${faces("major")}；正文 ${faces("minor")}。要换字体，改 ${DECK_FILE} 的 theme.fonts`,
  );
  for (const c of changes) {
    const p = c.piece;
    const mine = c.mine.length ? `留下自己加的 ${c.mine.length} 块（${c.mine.join("、")}）` : "";
    if (p) {
      const parts = [
        again && c.fresh ? "新加的" : "",
        p.colorMap ? "主题色换了用法" : "",
        p.bg ? `底色 ${p.bg}` : "",
        p.bgImage ? `底图 ${p.bgImage}` : "",
        p.name !== null && !p.master ? "不显示母版" : "",
        p.kept.length && p.kept.length === p.blocks.length
          ? ""
          : moving(p.blocks.length - p.kept.length),
        p.kept.length ? `原件 ${p.kept.length} 个` : "",
      ].filter(Boolean);
      say(
        `${c.label}：${parts.join("，")}${again && c.gone ? `；换掉了上次导入的 ${c.gone} 块` : ""}${mine ? `；${mine}` : ""}`,
      );
      if (p.alias !== null)
        say(
          `${typeof p.from === "string" ? `已经有叫「${p.alias}」的版式，模板里的这个` : `模板里不止一个版式叫「${p.alias}」，第 ${p.from!.nth} 个`}导入后改叫「${p.name}」`,
        );
    } else if (c.dropped) say(`${c.label}：新模板里没有，这个版式拿掉了`);
    else if (c.gone)
      say(`${c.label}：新模板里没有，拿掉了来自模板的 ${c.gone} 块${mine ? `，${mine}` : ""}`);
  }
  const kept = all.flatMap(p =>
    p.kept.map(k => `${p.name === null ? "母版" : `版式「${p.name}」`}的「${k.name}」（${k.why}）`),
  );
  if (kept.length)
    say(`原件 ${kept.length} 个：${kept.join("、")}。PPTX 里原样保留，网页上是带名字的虚线框`);
  const images = new Set(
    all.flatMap(p => [...p.images].flatMap(([key, { type }]) => (WEB_IMAGES[type] ? [key] : []))),
  );
  if (images.size) say(`图片：${images.size} 张存进了 assets/master/`);
  const slots = all.flatMap(p =>
    p.pageNumber?.bbox
      ? [slotText(p.name === null ? "母版" : `版式「${p.name}」`, p.pageNumber)]
      : [],
  );
  if (slots.length)
    say(
      `模板的页码占位符没搬：${slots.join("；")}。要页码，在母版或版式里照着加一块 {"tbox": {"runs": [{"field": "page"}]}}`,
    );
  const [turned, beside] = [false, true].map(aside =>
    moved.filter(p => (variantIn(p.file) !== null) === aside).map(called),
  ) as [string[], string[]];
  if (turned.length) say(`页面的版式：${turned.length} 页写上了 layout（${turned.join("、")}）`);
  if (beside.length) say(`没在用的方案也写上了 layout（${beside.join("、")}）`);
  for (const m of missing)
    say(
      `注意，deck.json 给页面 ${m.replace(/（/, " 指的版式「").replace(/）$/, "」")}模板里没有，这页没写 layout`,
    );
  if (hadLayouts)
    say("deck.json 的 pptx.layout、pptx.layouts 拿掉了：哪页用哪个版式现在写在页面上");
  for (const w of all.flatMap(p => p.warnings)) say(`注意，${w}`);
}
