import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, workDir } from "../../deck/chrome.ts";
import type { Font } from "../../deck/config.ts";
import { DeckError } from "../../deck/error.ts";
import { dump, type Obj } from "../../deck/json.ts";
import {
  asked,
  type Asked,
  palette,
  type Palette,
  tokensText,
  typefaces,
} from "../../deck/tokens.ts";
import { textAt } from "../../deck/read.ts";
import { assemble } from "../build.ts";
import { CONFIG_FILE, DECK_FILE, type Json, loadDeck, type Raw } from "../deck.ts";
import { formatForge } from "../format.ts";
import { readPng } from "../png.ts";
import { variantIn } from "../variants.ts";
import { checkWeb } from "../webblock.ts";
import { CLIENT } from "../audience.ts";
import { type Acting, carry, entryKey, lookKey, type Miss } from "./carry.ts";
import { scriptOf, sealOf, writtenFor } from "./written.ts";
import {
  carryComments,
  carryTemplate,
  configFor,
  leftInDeck,
  leftOnPage,
  marked,
  versionFor,
  notesOf,
} from "./carried.ts";
import { grown, meets, SLIDE, within } from "./box.ts";
import { blame, differing, expected, type Marked } from "./compare.ts";
import { colorIn, hexOf } from "./color.ts";
import { AWAY, Eye } from "./eye.ts";
import type { Begun, Cut, LineAt, Timing } from "./inpage.ts";
import { Keep, NOWHERE } from "./keep.ts";
import {
  apiece,
  type Cast,
  type Followed,
  isNumber,
  join as joinVersions,
  type Joined,
  NOISE,
} from "./joined.ts";
import { IDENTITY } from "./matrix.ts";
import {
  blocksOf,
  calledBy,
  Ids,
  isHerd,
  type Item,
  type Laid,
  nameOf,
  type Seat,
  stepIn,
  type Where,
} from "./lay.ts";
import {
  type Fate,
  type Fates,
  type Fits,
  entryOf,
  gridOf,
  holding,
  keyOf,
  LIVE,
  nativeOf,
  outOf,
  reachOf,
  type Read,
  sharedTop,
  unseen,
  wholeOf,
} from "./native.ts";
import {
  type Env,
  HALF,
  inMaster,
  type Line,
  type Part,
  regionOf,
  stepOf,
  three,
} from "./parts.ts";
import { type Bit, describe, type Node, type Rect, see, type Seen, type Style } from "./seen.ts";
import { openOld, outsideLine, type Shown, shownTo, type Source } from "./source.ts";
import { inside, linesIn, UNFITTED } from "./text.ts";

type Say = (line: string) => void;
type Instant = { step: number; at: number };
type Moment = readonly [at: string, mark: Marked];
type Suspect = { key: string; reach: Rect; bad: number };
type Trial = Suspect & { step: number; next: Suspect[] };
type Sheet = {
  page: number;
  lang: string;
  who: string;
  at: number;
  seen: Seen;
  html: string;
  presses: boolean[];
  instants: Instant[];
  old: Map<string, Uint8Array>;
  hovered: Record<string, [number, number]>;
  restless: Uint8Array | null;
  fates: Fates;
  fits: Fits;
  frames: Map<string, Rect>;
  tried: Map<string, number>;
  read: Read;
  items: Item[];
  acting: Acting;
  misses: Miss[];
  dropped: Set<string>;
  cleared: Set<string>;
  trials: Trial[];
  found: Where[];
  shown: Laid[];
  dirty: boolean;
  score: Score;
};
type Player = Cast & { sheet: Sheet };
type Group = { who: readonly string[]; seats: readonly Seat[]; acting: Acting };
type Plan = { above: Group[]; own: Group[] };
type Follower = Followed & { base: Sheet; numbers: Part[] };
type Score = {
  pixels: ReadonlyMap<string, number>;
  lines: number;
  clean: boolean;
  off: ReadonlySet<string>;
  notes: string[];
};
export type Told = {
  page: number;
  name: string;
  lang: string;
  audience: string;
  layoutOf: string;
  movedPx: number;
  steps: number;
  textOffPx: number;
  pixelsAtRest: number;
  pixelsMoving: Record<string, number>;
  pixelsHovering: Record<string, number>;
  web: { id: string; whole: boolean; why: string }[];
  charts: string[];
  settled: boolean;
  notes: string[];
};
export type Done = { pages: number; told: Told[]; notes: string[] };

const REST = "rest",
  STANDING = Infinity,
  MOST_PRESSES = 200,
  MOST_IDLE = 5,
  ROUNDS = 14,
  MOST_FITS = 4,
  SHARE = 0.004,
  WORDS_SHARE = 0.01,
  LEAST = 24,
  LINE_OFF = 1,
  LINE_NEAR = 0.2,
  NEARER = 2,
  FAR_OFF = 3,
  AS_MUCH = 0.9,
  MENDED = 0.75,
  RUNNING_MS = 2500,
  AGAIN_MS = 600,
  FEW_INSTANTS = 4,
  MOST_INSTANTS = 12,
  MOST_HOVERS = 12,
  MOST_QUOTED = 30,
  PIXELS = 1920 * 1080,
  GRID = ["bleed-x", "title-top", "body-top", "body-bottom", "foot-top"];

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
const hoverAt = (q: string): string => `hover ${q}`;
const momentOf = ({ step, at }: Instant): string => {
  const time = at === STANDING ? REST : String(at);
  return step || at === STANDING ? `${step}+${time}` : time;
};
const over = async (eye: Eye, spot: [number, number] | null): Promise<void> => {
  const [x, y] = spot ?? AWAY;
  await eye.point(x, y);
  await eye.ask("forgeOld.rest()");
};
const bare = (name: string) => name.trim().replace(/^["']|["']$/g, "");

function instantsOf(timings: readonly Timing[]): number[] {
  const running = timings.filter(m => m.duration > 0),
    wanted = running.flatMap(({ delay, duration }) =>
      [0.2, 0.6].map(part => Math.round(delay + duration * part)),
    ),
    all = [...new Set(wanted.filter(t => t > 0))].toSorted((a, b) => a - b),
    during = ({ delay, duration, iterations }: Timing, at: number) =>
      at > delay && (iterations === null || at < delay + duration * iterations);
  const out: number[] = [];
  let unseen = running;
  while (unseen.length && out.length < MOST_INSTANTS) {
    const seenAt = (at: number) => unseen.filter(m => during(m, at)).length,
      best = all.reduce((a, b) => (seenAt(b) > seenAt(a) ? b : a), all[0] ?? 0);
    if (!seenAt(best)) break;
    out.push(best);
    unseen = unseen.filter(m => !during(m, best));
  }
  const rest = all.filter(at => !out.includes(at)),
    more = Math.min(rest.length, FEW_INSTANTS - out.length);
  for (let k = 0; k < more; k++) out.push(rest[Math.floor(((k + 0.5) * rest.length) / more)]!);
  return out.toSorted((a, b) => a - b);
}

function fontsOf(seen: Seen, declared: ReadonlySet<string>): Env["fontOf"] {
  return (node: Node, style: Style) => {
    const stack = (style["font-family"] ?? "").split(",").map(bare),
      own = stack.find(family => declared.has(family)),
      used = (seen.usedFonts.get(node.q) ?? [])
        .map(name => (name.startsWith("*") ? (own ?? name.slice(1)) : name))
        .map(name => (name.startsWith(".") ? "system-ui" : name)),
      faces = typefaces(used.length ? used : stack),
      spare = typefaces(stack),
      lt = faces.latin ?? faces.ea ?? spare.latin ?? spare.ea ?? "Arial";
    return { lt, ea: faces.ea ?? (used.length ? (spare.ea ?? lt) : lt) };
  };
}

class Conversion {
  private readonly sheets: Sheet[] = [];
  private readonly views = new Map<string, { shown: Shown; file: string }>();
  private readonly shared = new Map<string, Sheet>();
  private readonly placed = new Map<string, Sheet>();
  private readonly cuts = new Map<string, Cut>();
  private readonly notes: string[] = [];
  private readonly tokens: Asked;
  private colors: Palette | null = null;
  private grid: Record<string, string> = {};
  private faces: Font[] = [];
  private oldAt = "";
  private master: Map<string, Map<string, Raw[]>> = new Map();
  private keep: Keep;
  private left = ROUNDS;
  private plans = new Map<string, Plan>();
  private readonly replaced = new Map<Item, Item>();
  private named = new Map<Item, string>();
  private readonly followers = new Map<Sheet, Follower>();
  private readonly spoken = new Map<Part, string>();

  constructor(
    private readonly source: Source,
    private readonly deck: string,
    private readonly work: string,
    private readonly old: Eye,
    private readonly now: Eye,
    private readonly title: string | undefined,
    private readonly say: Say,
  ) {
    const text = tokensText(source.root);
    this.tokens = text === null ? { colors: [], fonts: [] } : asked(text);
    this.keep = this.keeping(source.cfg.fonts);
    source.outside.forEach(this.note);
  }

  private keeping = (fonts: readonly Font[]): Keep =>
    new Keep(
      this.source.root,
      this.deck,
      fonts,
      () => [...this.views.values()].map(view => view.shown.html).join(""),
      ref => this.note(outsideLine(ref)),
    );

  private note = (line: string): void => {
    if (!this.notes.includes(line)) this.notes.push(line);
  };

  private async openAt(who: string): Promise<void> {
    const { file } = this.views.get(who)!;
    if (this.oldAt === file) return;
    this.oldAt = file;
    await this.old.go(file);
  }

  async readOld(): Promise<void> {
    const { readers, cfg, pages } = this.source;
    for (const who of readers.each) {
      const shown = await shownTo(this.source, who);
      if (!shown) continue;
      const file = join(this.work, `old-${this.views.size}.html`);
      writeFileSync(file, shown.html);
      this.views.set(who, { shown, file });
      for (const lang of cfg.langs)
        for (const [at, name] of shown.pages.entries()) {
          const html = shown.sections.get(lang)![at]!,
            page = pages.findIndex(p => p.name === name),
            key = `${lang} ${page} ${html}`;
          let sheet = this.shared.get(key);
          if (!sheet) {
            await this.openAt(who);
            sheet = await this.readSheet({ page, lang, who, at, html });
            this.shared.set(key, sheet);
            this.sheets.push(sheet);
          }
          this.placed.set(`${page} ${lang} ${who}`, sheet);
        }
    }
  }

  private async readSheet(
    given: Pick<Sheet, "page" | "lang" | "who" | "at" | "html">,
  ): Promise<Sheet> {
    const eye = this.old,
      open = (presses: readonly boolean[]) => eye.show(given.at, given.lang, presses);
    if (!(await open([]))) throw new DeckError(`老稿子的第 ${given.page + 1} 页打不开`);
    const old = new Map<string, Uint8Array>(),
      presses: boolean[] = [],
      notes: string[] = [];
    let instants: Instant[] = [],
      idle = 0;
    const begun = await eye.ask<Begun>(`forgeOld.begin(${JSON.stringify(given.html)})`);
    const watch = async (step: number, timings: readonly Timing[]): Promise<boolean> => {
      const times = begun.running ? [] : instantsOf(timings);
      for (const at of times) {
        await eye.ask(`forgeOld.at(${at})`);
        old.set(momentOf({ step, at }), await eye.png());
        instants.push({ step, at });
      }
      if (begun.running && !step) await sleep(RUNNING_MS);
      await eye.ask("forgeOld.rest()");
      const changed = await eye.ask<boolean>("forgeOld.stand()");
      if (changed) old.set(momentOf({ step, at: STANDING }), await eye.png());
      return changed;
    };
    await watch(0, begun.timings);
    while (presses.length < MOST_PRESSES && idle < MOST_IDLE) {
      const { turned, slow } = await eye.press(null);
      if (turned) break;
      presses.push(slow);
      const timings = await eye.ask<Timing[]>("forgeOld.began()"),
        changed = await watch(presses.length, timings);
      idle = changed || timings.length ? 0 : idle + 1;
    }
    const endless = idle === MOST_IDLE || presses.length === MOST_PRESSES;
    if (endless) presses.length -= idle;
    await eye.ask(`forgeOld.upTo(${presses.length})`);
    if (endless) {
      instants = instants.filter(({ step }) => step <= presses.length);
      notes.push(`老稿子这一页按了 ${presses.length + idle} 下还不翻页，新稿子里按完就翻`);
    }
    await open(presses);
    const told = await describe(eye, given.html, this.tokens);
    if (!this.colors) this.lookAt(told);
    let restless: Uint8Array | null = null;
    if (begun.running || told.touched.length) await sleep(RUNNING_MS);
    await eye.ask("forgeOld.rest()");
    old.set(REST, await eye.png());
    for (const step of presses.keys())
      if (old.has(momentOf({ step, at: STANDING }))) instants.push({ step, at: STANDING });
    if (told.touched.length) {
      const first = readPng(old.get(REST)!);
      await sleep(AGAIN_MS);
      restless = differing(first, readPng(await eye.png())).mask;
    }
    const wanted = [...new Set(told.hovers.map(h => h.trigger))],
      triggers = wanted.slice(0, MOST_HOVERS),
      hovered = triggers.length
        ? await eye.ask<Sheet["hovered"]>(`forgeOld.spots(${JSON.stringify(triggers)})`)
        : {};
    for (const [q, spot] of Object.entries(hovered)) {
      await over(eye, spot);
      old.set(hoverAt(q), await eye.png());
    }
    if (triggers.length) await over(eye, null);
    for (const href of new Set(told.unread))
      this.note(
        `样式文件 ${this.keep.called(href)} 读不到里面的写法。普通块照看到的样子搬了，留作网页块的可能少了它的样子，鼠标放上去的变化可能没搬，打开看一眼`,
      );
    const blind = wanted.length - Object.keys(hovered).length;
    if (blind) notes.push(`${blind} 处鼠标放上去的变化没有比过，打开放上去看一眼`);
    if (told.touched.length) notes.push("有脚本在动这一页，动到一半的样子没有比过，打开放一遍");
    for (const what of [
      ...told.passing.words.map(words => `「${short(words)}」`),
      ...told.passing.pictures
        .filter(({ ref }) => ref !== NOWHERE)
        .map(({ tag, ref, named, partly }) => {
          const name = (ref && this.keep.own(ref)) || calledBy(named);
          return `${PICTURED[tag] ?? LIVE[tag]!} ${name} ${partly ? "里的一部分" : ""}`;
        }),
    ])
      notes.push(`${what}只在按到一半时出现，按完就没了，没搬`);
    const seen = await see(eye, told);
    return {
      ...given,
      seen,
      presses,
      instants: instants.toSorted((a, b) => a.step - b.step || a.at - b.at),
      old,
      hovered,
      restless,
      fates: new Map(),
      fits: new Map(),
      frames: new Map(),
      tried: new Map(),
      read: { parts: [], asks: [], passages: [] },
      items: [],
      acting: { acts: [], counts: [], entries: new Map() },
      misses: [],
      dropped: new Set(),
      cleared: new Set(),
      trials: [],
      found: [],
      shown: [],
      dirty: true,
      score: { pixels: new Map(), lines: 0, clean: true, off: new Set(), notes },
    };
  }

  private lookAt({ colors, fonts, faces }: Pick<Seen, "colors" | "fonts" | "faces">): void {
    const { cfg } = this.source;
    this.colors = palette({
      colors: Object.fromEntries(
        Object.entries(colors).map(([name, text]) => {
          const color = colorIn(text);
          return [name, color && { hex: hexOf(color), a: color[3] }];
        }),
      ),
      fonts: Object.fromEntries(
        Object.entries(fonts).map(([name, stack]) => [
          name,
          stack.split(",").map(bare).filter(Boolean),
        ]),
      ),
    });
    this.colors.asides.forEach(this.note);
    this.faces = [
      ...cfg.fonts,
      ...faces.flatMap(({ family, weight, style, src }) => {
        const file = /url\(["']?(?:\.\/)?(assets\/[^"')]+)/.exec(src)?.[1];
        return file && !cfg.fonts.some(f => f.family === family)
          ? [{ file, family, weight, style }]
          : [];
      }),
    ];
    this.keep = this.keeping(this.faces);
  }

  private envOf(sheet: Sheet): Env {
    const { motions, hovers } = sheet.seen,
      stirred = new Set([...motions.map(m => m.q), ...hovers.map(h => h.subject)]),
      counters = motions
        .filter(m => m.frames.some(f => Object.keys(f.props).some(name => name.startsWith("--"))))
        .map(m => m.q);
    return {
      names: this.colors!.named,
      keep: src => this.keep.picture(src),
      called: ref => this.keep.called(ref),
      keepText: (name, text) =>
        this.keep.text(`${this.source.pages[sheet.page]!.name}-${name}`, text),
      fontOf: fontsOf(sheet.seen, new Set(this.faces.map(f => f.family))),
      ascents: sheet.seen.ascents,
      lang: sheet.lang,
      moverOf: node => {
        for (let up: Node | null = node; up; up = up.parent) if (stirred.has(up.q)) return up.q;
        return null;
      },
      counting: node => counters.some(q => inside(node, sheet.seen.nodes[q]!)),
      say: line => void (sheet.score.notes.includes(line) || sheet.score.notes.push(line)),
    };
  }

  private settle(sheet: Sheet): void {
    const env = this.envOf(sheet),
      { seen, fates, fits } = sheet;
    const join = (node: Node, why: string): void => {
      const was = node.step;
      env.say(
        `「${nameOf(node)}」本来按第 ${was} 下才出来，新稿子里和它外面那一块一起出来（${why}）`,
      );
      for (const one of seen.nodes)
        if (one.step === was && inside(one, node)) one.step = node.parent!.step;
    };
    const take = (asks: Read["asks"]): boolean => {
      const given = new Map<string, Fate["way"]>();
      for (const { node: asking, fate } of asks) {
        if (isNumber(wholeOf(asking))) continue;
        let node = wholeOf(asking),
          way = fate.way;
        while (true) {
          const key = keyOf(node),
            had = fates.get(key);
          if (given.get(key) === "whole" || given.get(key) === way) break;
          if (had?.way === "whole") {
            if (!node.parent) {
              const apart = apartFrom(asking);
              if (apart) {
                join(apart, fate.why);
                given.set(keyOf(apart), "whole");
              }
              break;
            }
            node = node.parent;
            way = "whole";
            continue;
          }
          if (had) way = "whole";
          fates.set(key, { way, why: fate.why });
          given.set(key, way);
          break;
        }
      }
      return given.size > 0;
    };
    while (true) {
      sheet.read = nativeOf(env, seen, fates, fits, sheet.frames);
      const done = carry(seen, sheet.read, sheet.dropped);
      sheet.items = done.items;
      sheet.acting = done;
      sheet.misses = done.misses;
      const container = crowded(sheet.read.parts);
      if (
        !take([
          ...sheet.read.asks,
          ...done.asks,
          ...(container && !sheet.read.asks.length && !done.asks.length ? [container] : []),
        ])
      )
        return;
    }
  }

  private async pieces(sheet: Sheet, parts: readonly Part[] = sheet.read.parts): Promise<void> {
    const page = this.source.pages[sheet.page]!.name;
    let shown = false;
    for (const part of parts) {
      if (!part.web) continue;
      const { node, box, web } = part,
        [x, y, w, h] = node.laid!.rect,
        m = node.parent?.m ?? [1, 0, 0, 1, 0, 0],
        spot = [x + m[4] - box[0], y + m[5] - box[1], w, h],
        hidden = web.apart.map(one => one.q),
        only = web.only?.q ?? null,
        key = `${sheet.lang} ${sheet.page} ${sheet.who} ${node.q} ${web.shell} ${spot.join()} ${hidden.join()} ${only}`;
      let cut = this.cuts.get(key);
      if (!cut) {
        if (!shown) {
          await this.openAt(sheet.who);
          await this.old.show(sheet.at, sheet.lang, sheet.presses);
          await this.old.ask("forgeOld.tag()");
          await this.old.ask("forgeOld.rest()");
          shown = true;
        }
        cut = await this.old.ask<Cut>(
          `forgeOld.cut(${JSON.stringify({
            roots: [{ q: node.q, shell: web.shell, at: spot }],
            without: node.parent ? [] : [".pgno"],
            hidden,
            only,
            scripts: sheet.seen.touched.some(q => holding(part, sheet.seen.nodes[q]!)),
          })})`,
        );
        this.cuts.set(key, cut);
      }
      part.block = {
        html: await this.keep.piece(`${page}-${nameOf(node)}`, cut, sheet.lang),
      };
    }
  }

  private playersOn(page: number, lang: string): Player[] {
    const all = this.source.readers.each.flatMap(who => {
        const sheet = this.placed.get(`${page} ${lang} ${who}`);
        return sheet ? [{ who, sheet }] : [];
      }),
      by = Map.groupBy(all, one => one.sheet);
    return [...by].map(([sheet, whos]) => ({
      sheet,
      who: whos.map(one => one.who),
      items: sheet.items,
      seen: sheet.seen,
      acting: sheet.acting,
    }));
  }

  private apart(page: number, lang: string): Plan {
    const sides = this.playersOn(page, lang).map(player => {
      const [above, own] = splitMaster(player.items),
        group = (items: readonly Item[]) => ({
          who: player.who,
          ...apiece({ ...player, items }),
        });
      return { above: group(above), own: group(own) };
    });
    return { above: sides.map(one => one.above), own: sides.map(one => one.own) };
  }

  private joinPages(): void {
    const { cfg, pages } = this.source;
    for (const page of pages.keys()) {
      const made = cfg.langs.flatMap(lang => {
          const players = this.playersOn(page, lang).toSorted(
            (a, b) => leads(a.who) - leads(b.who),
          );
          this.plans.set(`${page} ${lang}`, this.apart(page, lang));
          if (players.length < 2) return [];
          const side = (k: 0 | 1) => {
            const casts = players.map(one => ({ ...one, items: splitMaster(one.items)[k]! }));
            return joinVersions(casts);
          };
          return [{ lang, players, above: side(0), own: side(1) }];
        }),
        failed = made.find(one => "why" in one.own);
      if (failed && "why" in failed.own) {
        const { cast, why } = failed.own;
        for (const { players } of made)
          this.tell(
            players.map(one => one.sheet),
            `这一页还是每个版本各有一套块，一样的字要每套都改。「${this.versionOf(cast.who)}」版${why}`,
          );
      }
      for (const { lang, players, above, own } of made) {
        const plan = this.plans.get(`${page} ${lang}`)!,
          who = players.flatMap(one => one.who);
        if (!("why" in above)) plan.above = [this.together(above, who)];
        if (!failed && !("why" in own)) {
          plan.own = [this.together(own, who)];
          this.follow(players, own);
        }
      }
      this.tellMoved(page);
    }
  }

  private together({ seats, acting, stands }: Joined, who: readonly string[]): Group {
    for (const [item, stand] of stands) this.replaced.set(item, stand);
    return { who, seats, acting };
  }

  private follow([base, ...others]: readonly Player[], { followed }: Joined): void {
    const sheets = new Map(others.map(one => [one.sheet.seen, one.sheet]));
    for (const [{ seen }, one] of followed) {
      const sheet = sheets.get(seen)!;
      this.followers.set(sheet, {
        ...one,
        base: base!.sheet,
        numbers: sheet.read.parts.filter(part => isNumber(part.node)),
      });
    }
  }

  private tellMoved(page: number): void {
    const mine = [...this.followers].filter(([sheet]) => sheet.page === page);
    for (const [, all] of Map.groupBy(mine, ([sheet]) => sheet.who)) {
      const moved = Math.max(...all.map(([, one]) => one.moved)),
        [sheet, { base }] = all[0]!;
      if (moved > NOISE)
        this.tell(
          all.map(([one]) => one),
          `这一页照「${this.versionOf([base.who])}」版的位置放。两版都有的内容，和「${this.versionOf([sheet.who])}」版原来的位置最多差 ${moved.toFixed(1)} px`,
        );
    }
  }

  private tell(sheets: readonly Sheet[], line: string): void {
    for (const { score } of sheets) if (!score.notes.includes(line)) score.notes.push(line);
  }

  private versionOf([who]: readonly string[]): string {
    return versionFor(this.source, who!);
  }

  private async lay(): Promise<Raw[]> {
    const { cfg, pages, readers } = this.source,
      whole = new Ids(),
      sides = new Map<string, { above: Raw[]; own: Raw[]; who: readonly string[] }>();
    this.named = new Map();
    const order = (who: readonly string[]) => readers.each.filter(one => who.includes(one));
    for (const page of pages.keys()) {
      const entered = new Map<string, string>();
      for (const lang of cfg.langs) {
        const ids = new Ids(entered),
          players = this.playersOn(page, lang),
          plan = this.plans.get(`${page} ${lang}`) ?? this.apart(page, lang),
          taken = new Map(players.flatMap(one => one.who).map(who => [who, new Set<string>()])),
          laid = new Map([...taken.keys()].map(who => [who, [] as Laid[]]));
        const drawn = (groups: readonly Group[], from: Ids): Raw[] => {
          const lists = new Map<string, Raw[]>();
          for (const { who, seats, acting } of groups) {
            const used = new Set(who.flatMap(one => [...taken.get(one)!])),
              found: Laid[] = [],
              dress = {
                seal: sealOf(acting),
                entries: acting.entries,
                readers: (own: readonly string[]) => order(own).flatMap(readers.of),
              },
              list = blocksOf(seats, who, from, used, dress, found);
            for (const one of who) {
              lists.set(one, list);
              used.forEach(id => taken.get(one)!.add(id));
              laid.get(one)!.push(...found.filter(spot => spot.who.includes(one)));
            }
            for (const { item, id } of found) this.named.set(item, id);
          }
          return groups.length === 1
            ? [...lists.values()][0]!
            : marked(new Map(order([...lists.keys()]).map(who => [who, lists.get(who)!])), readers);
        };
        sides.set(`${page} ${lang}`, {
          above: drawn(plan.above, whole),
          own: drawn(plan.own, ids),
          who: [...taken.keys()],
        });
        for (const { sheet, who } of players) sheet.shown = laid.get(who[0]!)!;
      }
    }
    for (const [item, stand] of this.replaced) this.named.set(item, this.named.get(stand)!);
    for (const sheet of this.sheets)
      sheet.found = splitMaster(sheet.items)
        .flat()
        .flatMap(inward)
        .map(item => ({
          id: this.named.get(item)!,
          item,
          part: isHerd(item) ? null : item,
          node: item.node,
        }));
    const masters = [...sides].flatMap(([key, { above, who }]) => {
        const [page, lang] = key.split(" ") as [string, string];
        return who.map(one => ({
          page: Number(page),
          lang,
          who: one,
          everyone: who.length === this.views.size,
          list: seenBy(above, readers.of(one)),
        }));
      }),
      common = masters.filter(one => one.everyone);
    this.master = new Map(
      cfg.langs.map(lang => [
        lang,
        new Map(
          readers.each.map(who => [
            who,
            commonest(
              (common.length ? common : masters)
                .filter(one => one.lang === lang && one.who === who)
                .map(one => one.list),
            ),
          ]),
        ),
      ]),
    );
    const usual = ({ lang, who }: { lang: string; who: string }) =>
      JSON.stringify(this.master.get(lang)!.get(who));
    return pages.map((page, k): Raw => {
      const mine = masters.filter(one => one.page === k),
        apart = mine.some(one => JSON.stringify(one.list) !== usual(one)),
        ground = this.groundOf(k),
        web = this.effects(k);
      return {
        ...(page.for?.length ? { for: page.for } : {}),
        ...(page.hidden ? { hidden: true } : {}),
        ...(apart ? { master: false } : {}),
        ...(ground ? { bg_color: ground } : {}),
        ...(web ? { web } : {}),
        ...Object.fromEntries(
          cfg.langs.map(lang => {
            const { above, own, who } = sides.get(`${k} ${lang}`)!,
              titles = new Set(
                who.map(one => titleOf(this.placed.get(`${k} ${lang} ${one}`)!.seen)),
              ),
              [title] = titles,
              said = notesOf(page, lang, readers);
            return [
              lang,
              {
                ...(titles.size === 1 && title ? { title } : {}),
                blocks: apart ? [...above, ...own] : own,
                ...(said.length ? { notes: said } : {}),
              },
            ];
          }),
        ),
      };
    });
  }

  private effects(page: number): Raw | null {
    const { langs } = this.source.cfg,
      actings = new Map(
        langs.map(lang => {
          const plan = this.plans.get(`${page} ${lang}`) ?? this.apart(page, lang);
          return [lang, plan.own.map(one => one.acting)];
        }),
      );
    const read = (scoped: boolean) =>
      langs.map(lang => {
        const all = actings
          .get(lang)!
          .map(acting =>
            writtenFor(
              acting,
              item => this.named.get(item)!,
              scoped ? `:scope[lang="${lang}"]` : "",
              scoped ? `${lang}-` : "",
            ),
          );
        return {
          lang,
          css: [...new Set(all.flatMap(one => one.rules))].join("\n"),
          scripts: all.flatMap(one => one.scripts),
        };
      });
    const plain = read(false),
      alike = plain.every(one => one.css === plain[0]!.css),
      css = alike
        ? plain[0]!.css
        : read(true)
            .map(one => one.css)
            .filter(Boolean)
            .join("\n"),
      js = scriptOf(new Map(plain.map(one => [one.lang, one.scripts]))),
      { name } = this.source.pages[page]!;
    return css || js
      ? {
          ...(css ? { css: this.keep.text(`${name}.css`, `${css}\n`) } : {}),
          ...(js ? { js: this.keep.text(`${name}.js`, `${js}\n`) } : {}),
        }
      : null;
  }

  private groundOf(page: number): string | null {
    const found = new Set(
      this.sheets
        .filter(s => s.page === page)
        .toSorted((a, b) => Number(this.followers.has(a)) - Number(this.followers.has(b)))
        .map(({ seen }) => colorIn(seen.nodes[0]!.laid!.style["background-color"]!)!)
        .filter(color => color[3] > 0)
        .map(hexOf),
    );
    if (found.size > 1)
      this.note(`第 ${page + 1} 页几种语言或版本的底色不一样，新稿子一页只有一种，用了第一种`);
    const [hex] = found,
      base = this.colors!.theme.colors.bg1 ?? "FFFFFF";
    if (!hex || hex === base) return null;
    const named = this.colors!.named.get(hex);
    return named ? `#${named}` : `#${hex}`;
  }

  private write(raws: readonly Raw[], showHidden: boolean): void {
    const { cfg, pages } = this.source,
      { theme } = this.colors!,
      master = Object.fromEntries(
        cfg.langs.map(lang => [lang, marked(this.master.get(lang)!, this.source.readers)]),
      );
    const config = configFor(
      { ...this.source, raw: { ...this.source.raw, fonts: this.faces as unknown as Obj[] } },
      this.title,
      this.keep,
      this.note,
    );
    mkdirSync(join(this.deck, "pages"), { recursive: true });
    writeFileSync(join(this.deck, CONFIG_FILE), dump(config, { indent: 2 }) + "\n");
    writeFileSync(
      join(this.deck, DECK_FILE),
      formatForge({
        schema: "deck.v1",
        width: 960,
        height: 540,
        langs: [...cfg.langs],
        ...(Object.keys(theme.colors).length || Object.keys(theme.fonts).length
          ? {
              theme: {
                colors: Object.fromEntries(
                  Object.entries(theme.colors).map(([slot, hex]) => [slot, `#${hex}`]),
                ),
                fonts: theme.fonts as Raw,
              },
            }
          : {}),
        guides: this.guides(),
        ...(Object.values(master).some(list => list.length) ? { master } : {}),
      }),
    );
    const files = pages.map(p => p.file.replace(/\.html$/, ".forge")),
      clash = files.some(file => variantIn(file) !== null);
    for (const [k, raw] of raws.entries()) {
      const { hidden, ...rest } = raw,
        file = clash ? `${String(k + 1).padStart(2, "0")}-${pages[k]!.name}.forge` : files[k]!;
      writeFileSync(
        join(this.deck, "pages", file),
        formatForge(showHidden || hidden === undefined ? rest : { hidden, ...rest }),
      );
    }
  }

  private guides(): Json[] {
    const given = this.source.cfg.pptx.guides,
      at = (name: string) => parseFloat(this.grid[`--${name}`] ?? "") || 0,
      left = at("bleed-x"),
      { x, y } = given ?? {
        x: [left, 1920 - left],
        y: GRID.slice(1).map(at),
      };
    return [
      ...x.map(v => ({ orient: "v", pos: three(Number(v) * HALF) })),
      ...y.map(v => ({ orient: "h", pos: three(Number(v) * HALF) })),
    ];
  }

  async build(showHidden: boolean): Promise<Map<string, string>> {
    this.write(await this.lay(), showHidden);
    const deck = loadDeck(this.deck),
      out = new Map<string, string>();
    for (const who of this.views.keys()) {
      const file = join(this.work, `new-${out.size}.html`),
        [html] = await assemble(
          deck,
          { name: {}, audience: who, notes: false, id: who, file: who, parked: false },
          true,
          checkWeb,
        );
      writeFileSync(file, html);
      out.set(who, file);
    }
    return out;
  }

  private async judge(sheet: Sheet): Promise<void> {
    const eye = this.now,
      running = sheet.seen.touched.length > 0,
      reveals = [...new Set(sheet.items.flatMap(item => stepIn(item) ?? []))].toSorted(
        (a, b) => a - b,
      );
    await eye.show(sheet.at, sheet.lang);
    const marks = new Map<string, Marked>();
    const look = async (moment: string) => {
      const old = sheet.old.get(moment)!,
        now = await eye.png(),
        mark = Buffer.compare(old, now)
          ? differing(readPng(old), readPng(now))
          : { mask: new Uint8Array(PIXELS), raw: 0, bad: 0 };
      marks.set(moment, unrest(mark, sheet.restless));
    };
    for (const step of [0, ...reveals]) {
      if (step) await eye.press(false);
      const mine = sheet.instants.filter(one => one.step === step);
      for (const { at } of mine) {
        if (at === STANDING) {
          if (running && !step) await sleep(RUNNING_MS);
          await eye.ask("forgeOld.rest()");
        } else await eye.ask(`forgeOld.at(${at})`);
        await look(momentOf({ step, at }));
      }
      await eye.ask("forgeOld.rest()");
    }
    if (running) await sleep(RUNNING_MS);
    await eye.ask("forgeOld.rest()");
    await look(REST);
    for (const [q, spot] of Object.entries(sheet.hovered)) {
      await over(eye, spot);
      await look(hoverAt(q));
    }
    if (Object.keys(sheet.hovered).length) await over(eye, null);
    const lines = await eye.ask<LineAt[]>("forgeOld.lines()"),
      plots = await eye.ask<Record<string, Rect>>("forgeOld.plots()");
    sheet.score = {
      ...sheet.score,
      pixels: new Map([...marks].map(([at, { raw }]) => [at, raw / PIXELS])),
      lines: 0,
      clean: true,
      off: new Set(),
    };
    const shifted = this.frame(sheet, plots);
    sheet.dirty = this.weigh(sheet, marks, lines) || shifted;
  }

  private async judgeFollower(sheet: Sheet, follower: Follower): Promise<void> {
    const eye = this.now,
      { base, own, same, numbers } = follower,
      running = [sheet, base].some(one => one.seen.touched.length > 0),
      { clean } = sheet.score;
    await eye.show(sheet.at, sheet.lang);
    for (const _ of new Set(sheet.shown.flatMap(({ item }) => stepIn(item) ?? []))) {
      await eye.press(false);
      await eye.ask("forgeOld.rest()");
    }
    if (running) await sleep(RUNNING_MS);
    await eye.ask("forgeOld.rest()");
    const now = readPng(await eye.png()),
      parts = sheet.shown.flatMap(({ part }) => part ?? []),
      shared = new Set(same.flatMap(one => one.theirs)),
      solid = ({ role, web }: Part) => role !== "ground" && role !== "edge" && !web?.shell,
      regions = (all: Iterable<Part>) => [...all].map(({ region }) => grown(region, 2)),
      picture = expected(readPng(base.old.get(REST)!), readPng(sheet.old.get(REST)!), now, {
        own: regions([...own, ...numbers, ...base.read.parts.filter(part => isNumber(part.node))]),
        moved: regions(
          same
            .filter(one => one.moved > 0)
            .flatMap(one => [...one.mine, ...one.theirs])
            .filter(solid),
        ),
        left: regions(base.read.parts.filter(part => !shared.has(part) && !isNumber(part.node))),
      }),
      mark = unrest(unrest(differing(picture, now), sheet.restless), base.restless),
      { by, loose } = blame(mark, parts),
      lines = await eye.ask<LineAt[]>("forgeOld.lines()"),
      off = Math.max(
        0,
        ...sheet.shown.map(({ id, part }) => {
          const was = part && isNumber(part.node) ? (numbers[0] ?? part) : part;
          return was?.lines.length
            ? drift(
                was.lines,
                lines.filter(l => l.id === id),
              )
            : 0;
        }),
      );
    sheet.score = {
      ...sheet.score,
      pixels: new Map([...sheet.score.pixels, [REST, mark.raw / PIXELS]]),
      lines: off,
      clean:
        clean &&
        off <= LINE_OFF &&
        loose <= LEAST &&
        [...by].every(
          ([{ region, role }, bad]) =>
            role === "chart" || bad <= allowed(region, role === "text" ? WORDS_SHARE : SHARE),
        ),
    };
  }

  private frame(sheet: Sheet, plots: Readonly<Record<string, Rect>>): boolean {
    let changed = false;
    for (const { id, part } of sheet.shown) {
      const want = part?.node.chart?.plot,
        got = plots[id],
        key = part ? keyOf(part.node) : "",
        times = sheet.tried.get(key) ?? 0;
      if (!part || !want || !got || times >= MOST_FITS) continue;
      if (want.every((v, k) => Math.abs(v - got[k]!) < LINE_OFF)) continue;
      const [x, y, w, h] = part.box,
        [bx, by] = [want[2] - got[2], want[3] - got[3]],
        next: Rect = [x + want[0] - got[0], y + want[1] - got[1], w + bx, h + by];
      sheet.frames.set(key, next);
      sheet.tried.set(key, times + 1);
      changed = true;
    }
    return changed;
  }

  private weigh(sheet: Sheet, marks: Map<string, Marked>, lines: readonly LineAt[]): boolean {
    const { seen, fates, tried } = sheet,
      parts = sheet.read.parts,
      fitting = new Set<Part>();
    let changed = false;
    for (const { id, part } of sheet.shown) {
      if (!part?.lines.length) continue;
      const off = this.fit(
        sheet,
        part,
        lines.filter(l => l.id === id),
      );
      sheet.score.lines = Math.max(sheet.score.lines, off);
      const key = part.lines[0]!.key || keyOf(part.node),
        times = (tried.get(key) ?? 0) + 1;
      if (off > LINE_NEAR && off <= LINE_OFF && part.lines[0]!.key && times <= NEARER) {
        tried.set(key, times);
        changed = true;
      }
      if (off > LINE_OFF) {
        const stuck = times > MOST_FITS || !part.lines[0]!.key;
        sheet.score.clean = false;
        tried.set(key, times);
        if (stuck) this.lower(sheet, part, "字排得不一样");
        fitting.add(part);
        if (!stuck || !isNumber(part.node)) changed = true;
      }
    }
    const failing = new Map<Part, number>();
    for (const [at, mark] of marks) {
      if (at !== REST) {
        if (at.endsWith(REST)) this.stands(sheet, at, mark);
        else if (this.stirs(sheet, at, mark, marks.get(REST)!.bad)) changed = true;
        continue;
      }
      const { by, loose, spot } = blame(mark, parts);
      for (const [part, bad] of by) {
        const share = bad / allowed(part.region, part.role === "text" ? WORDS_SHARE : SHARE);
        if (share <= 1 || part.role === "chart") continue;
        sheet.score.clean = false;
        if (!fitting.has(part)) failing.set(part, Math.max(share, failing.get(part) ?? 0));
      }
      if (loose > LEAST) sheet.score.clean = false;
      if (loose > LEAST && spot && !changed) {
        const [x, y, w, h] = spot,
          near = seen.nodes.findLast(
            ({ laid }) =>
              laid &&
              laid.rect[0] <= x + 1 &&
              laid.rect[1] <= y + 1 &&
              laid.rect[0] + laid.rect[2] >= x + w - 1 &&
              laid.rect[1] + laid.rect[3] >= y + h - 1,
          );
        if (near && fates.get(keyOf(near))?.way !== "whole") {
          fates.set(keyOf(near), { way: "whole", why: "有一处没画出来" });
          changed = true;
        }
      }
    }
    for (const part of failing.keys()) {
      const under = [...failing.keys()].some(
        other =>
          other !== part && parts.indexOf(other) < parts.indexOf(part) && overlap(other, part),
      );
      if (!under && this.lower(sheet, part, unlike(part))) changed = true;
    }
    return this.doubt(sheet, marks, !changed && this.left > 2) || changed;
  }

  private doubt(sheet: Sheet, marks: ReadonlyMap<string, Marked>, more: boolean): boolean {
    const { read, dropped, cleared, trials } = sheet,
      moments = Map.groupBy(
        [...marks].filter(([at]) => at.includes("+")),
        ([at]) => parseInt(at),
      ),
      wrong = new Map<number, Suspect[]>(),
      busy = new Set<number>();
    for (const [step, all] of moments) {
      const trial = trials.find(t => t.step === step);
      if (trial && badIn(all, trial.reach) > trial.bad * MENDED) {
        dropped.delete(trial.key);
        busy.add(step);
        wrong.set(step, trial.next);
        continue;
      }
      const off = all.filter(([, mark]) => {
        const { by, loose } = blame(mark, read.parts);
        return (
          loose > allowed(SLIDE) ||
          [...by].some(
            ([{ region, role }, count]) => role !== "chart" && count > allowed(region) * FAR_OFF,
          )
        );
      });
      if (off.length) wrong.set(step, this.suspects(sheet, step, all, off));
    }
    const restored = busy.size > 0;
    sheet.trials = [];
    if (more)
      for (const [step, all] of wrong) {
        const [first, ...next] = all.filter(({ key }) => !cleared.has(key));
        if (!first || busy.has(step - 1) || busy.has(step + 1)) continue;
        busy.add(step);
        dropped.add(first.key);
        cleared.add(first.key);
        sheet.trials.push({ ...first, step, next });
      }
    return restored || sheet.trials.length > 0;
  }

  private suspects(
    { seen, cleared, misses }: Sheet,
    step: number,
    all: readonly Moment[],
    off: readonly Moment[],
  ): Suspect[] {
    const reachAt = (q: number, motions: Seen["motions"], shadow = "none"): Rect => {
      const node = seen.nodes[q]!,
        own = reachOf({ ...seen, motions, hovers: [] }, node);
      return within(
        grown(regionOf(node.parent?.m ?? IDENTITY, own), outOf({ "box-shadow": shadow })),
        SLIDE,
      );
    };
    const missed = (q: number, at: number, middle: boolean) =>
        misses.some(m => m.node.q === q && m.step === at && m.middle === middle),
      rest = off.some(([at]) => at.endsWith(REST)),
      moving = off.some(([at]) => !at.endsWith(REST)),
      looks = seen.middles.filter(
        m =>
          ((m.step === step && (rest || m.shifts.length)) ||
            (moving && m.step === step - 1 && m.shifts.length)) &&
          !missed(m.q, m.step, true),
      ),
      entries = seen.motions.filter(
        m =>
          moving &&
          m.shift &&
          m.step === step &&
          seen.nodes[m.q]!.step === step &&
          !missed(m.q, step, false),
      ),
      reaches = new Map([
        ...[...Map.groupBy(entries, m => entryKey(seen, m))].map(
          ([key, own]) => [key, reachAt(own[0]!.q, own)] as const,
        ),
        ...looks.map(m => [lookKey(m.q, m.step), reachAt(m.q, [], m.props["box-shadow"])] as const),
      ]);
    let left = [...reaches]
      .filter(([key]) => !cleared.has(key))
      .map(([key, reach]) => ({ key, reach, bad: badIn(off, reach) }))
      .filter(({ bad }) => bad > LEAST);
    const out: Suspect[] = [];
    while (left.length) {
      const most = Math.max(...left.map(one => one.bad)) * AS_MUCH,
        first = left
          .filter(one => one.bad >= most)
          .reduce((a, b) => (areaOf(b.reach) < areaOf(a.reach) ? b : a));
      out.push({ ...first, bad: badIn(all, first.reach) });
      left = left.filter(one => one !== first);
    }
    return out;
  }

  private stands({ read, score }: Sheet, moment: string, mark: Marked): void {
    const step = parseInt(moment),
      { by, loose } = blame(mark, read.parts);
    if (
      loose <= LEAST &&
      [...by].every(([{ region, role }, bad]) => role === "chart" || bad <= allowed(region))
    )
      return;
    score.off = new Set([
      ...score.off,
      `${step ? `按完第 ${step} 下停住时` : "刚翻到、还没按时"}的样子和老稿子不完全一样，打开按一遍`,
    ]);
  }

  private stirs(
    { seen, fates, read, tried, score }: Sheet,
    at: string,
    mark: Marked,
    still: number,
  ): boolean {
    const webs = read.parts.filter(p => p.web && !p.web.shell),
      hovering = at.startsWith("hover"),
      step = at.includes("+") ? parseInt(at) : 0,
      tops = new Set(
        hovering
          ? seen.hovers
              .filter(h => hoverAt(String(h.trigger)) === at)
              .map(h => sharedTop(seen, [h.trigger, h.subject]))
          : seen.motions
              .filter(m => m.step === step)
              .toSorted((a, b) => Number(b.shift) - Number(a.shift))
              .map(m => wholeOf(seen.nodes[m.q]!)),
      ),
      glides = new Set(
        seen.motions
          .filter(m => step && m.step === step && m.shift)
          .map(m => wholeOf(seen.nodes[m.q]!)),
      ),
      owners = [...tops]
        .filter(node => node.laid)
        .toSorted((a, b) => a.q - b.q)
        .map(node => ({
          node,
          region: regionOf(node.parent?.m ?? IDENTITY, reachOf(seen, node)),
        }));
    const { by, loose } = blame(mark, owners);
    let changed = false;
    if (loose > still + LEAST) score.clean = false;
    for (const [{ node, region }, bad] of by) {
      if (bad <= allowed(region)) continue;
      if (glides.has(node)) {
        score.off = new Set([
          ...score.off,
          `第 ${step} 下出来的过程和老稿子不完全一样，打开按一遍`,
        ]);
        continue;
      }
      score.clean = false;
      const web = webs.find(p => holding(p, node)),
        own = web?.web!.only ?? web?.node ?? node,
        why = hovering ? "鼠标放上去和老稿子不一样" : "动起来和老稿子不一样";
      if (tried.get(`${keyOf(own)} ${web ? "web" : ""}`)) continue;
      tried.set(`${keyOf(own)} ${web ? "web" : ""}`, 1);
      const up = web ? own.parent : own;
      if (!up?.laid || up.step !== own.step) continue;
      fates.set(keyOf(up), { way: "whole", why });
      changed = true;
    }
    return changed;
  }

  private fit(sheet: Sheet, part: Part, now: readonly LineAt[]): number {
    const was = part.lines;
    if (!sameLines(was, now)) {
      const key = was[0]!.key,
        had = sheet.fits.get(key) ?? UNFITTED;
      if (!had.breaks && key) sheet.fits.set(key, { ...had, breaks: true });
      return LINE_OFF * 2;
    }
    let off = 0;
    const keys = new Set(was.map(l => l.key));
    for (const key of keys) {
      const at = was.flatMap((l, k) => (l.key === key ? [k] : [])),
        gaps = at.map(k => gapOf(was[k]!, now[k]!)),
        worst = worstOf(gaps);
      off = Math.max(off, worst);
      if (worst <= LINE_NEAR || !key) continue;
      const had = sheet.fits.get(key) ?? UNFITTED,
        long = gaps.toSorted((a, b) => b.n - a.n)[0]!,
        mean = (pick: (g: (typeof gaps)[number]) => number) =>
          gaps.reduce((sum, g) => sum + pick(g), 0) / gaps.length;
      sheet.fits.set(key, {
        ...had,
        dx: had.dx + mean(g => g.dx) / part.scale,
        dy: had.dy + mean(g => g.dy) / part.scale,
        spacing: had.spacing + (Math.abs(long.dw) > LINE_OFF / 2 ? (long.dw * HALF) / long.n : 0),
      });
    }
    return off;
  }

  private lower(sheet: Sheet, part: Part, why: string): boolean {
    if (isNumber(part.node)) {
      const line = `页码${why}：页码要跟着页数变，不留作网页块`;
      if (!sheet.score.notes.includes(line)) sheet.score.notes.push(line);
      return false;
    }
    const { fates } = sheet,
      node =
        part.role === "text" && part.notes.length && stepOf(part) !== part.node.step
          ? entryOf(part.notes[0]!.node, part.node)
          : wholeOf(part.node),
      key = keyOf(node),
      had = fates.get(key);
    const set = (where: Node, fate: Fate): boolean => {
      fates.set(keyOf(where), fate);
      return true;
    };
    if (part.web && !part.web.shell) {
      if (!node.parent || part.web.only) return false;
      let up = node.parent;
      while (!up.laid && up.parent) up = up.parent;
      if (up.step !== node.step) return false;
      return set(up, { way: "whole", why: part.web.why });
    }
    if (part.role === "chart") return false;
    const grid = gridOf(node);
    if (grid) return set(grid, { way: "whole", why });
    if (part.web) return set(node, { way: "whole", why });
    if (part.role === "ground" || part.role === "edge") return set(node, { way: "shell", why });
    if (part.role === "drawing" && !had) return set(node, { way: "picture", why });
    if (part.role === "table" && !had) return set(node, { way: "cells", why });
    if (/^[uo]l$/.test(node.tag) && !had && part.role === "text")
      return set(node, { way: "spread", why });
    return set(node, { way: "whole", why });
  }

  async round(files: Map<string, string>): Promise<boolean> {
    let left = false;
    for (const [who, file] of files) {
      const mine = this.sheets.filter(s => s.who === who && s.dirty);
      if (!mine.length) continue;
      await this.now.go(file);
      for (const sheet of mine) {
        await this.judge(sheet);
        left ||= sheet.dirty;
      }
    }
    return left;
  }

  async run(): Promise<Done> {
    await this.readOld();
    this.grid = await this.old.ask(`forgeOld.vars(${JSON.stringify(GRID.map(g => `--${g}`))})`);
    for (let round = 1; ; round++) {
      this.left = ROUNDS - round;
      for (const sheet of this.sheets) {
        if (!sheet.dirty) continue;
        if (round === ROUNDS) {
          for (const node of sheet.seen.nodes)
            if (!node.parent || (node.step !== node.parent.step && wholeOf(node) === node))
              sheet.fates.set(keyOf(node), { way: "whole", why: "试了几遍都对不上" });
          sheet.fits.clear();
        }
        this.settle(sheet);
        await this.pieces(sheet);
      }
      const files = await this.build(true);
      if (!(await this.round(files)) || round > ROUNDS) break;
    }
    await this.finish();
    return {
      pages: this.source.pages.length,
      told: this.sheets.map(sheet => this.told(sheet)),
      notes: this.notes,
    };
  }

  private async finish(): Promise<void> {
    this.left = 0;
    this.keep.again();
    for (const sheet of this.sheets) this.settle(sheet);
    this.joinPages();
    const used = new Set(
      [...this.plans.values()].flatMap(({ above, own }) =>
        [...above, ...own].flatMap(one => one.seats.flatMap(partsIn)),
      ),
    );
    for (const sheet of this.sheets.toSorted(
      (a, b) => Number(this.followers.has(a)) - Number(this.followers.has(b)),
    ))
      await this.pieces(
        sheet,
        sheet.read.parts.filter(part => used.has(part)),
      );
    const files = await this.build(true),
      lost: string[] = [];
    for (const [who, file] of files) {
      await this.now.go(file);
      for (const sheet of this.sheets.filter(s => s.who === who)) {
        const follower = this.followers.get(sheet);
        await (follower ? this.judgeFollower(sheet, follower) : this.judge(sheet));
        lost.push(...(await this.missing(sheet)));
      }
    }
    if (lost.length)
      throw new DeckError(`有内容没搬过来，没建稿子：\n${[...new Set(lost)].join("\n")}`);
    const raws = await this.lay();
    this.write(raws, false);
    this.keep.tidy(
      JSON.stringify(raws) +
        [CONFIG_FILE, DECK_FILE].map(name => textAt(join(this.deck, name))).join("\n"),
    );
    carryTemplate(this.source, this.deck, this.note);
    this.report();
    carryComments(this.source, this.deck, this.spot, this.say);
  }

  private spot = (page: string, lang: string, element: string): string | null => {
    const k = this.source.pages.findIndex(p => p.name === page);
    for (const sheet of this.sheets) {
      if (sheet.page !== k || sheet.lang !== lang) continue;
      const node = sheet.seen.nodes.find(n => n.e === element);
      if (!node) continue;
      const own = sheet.found.filter(f => inside(f.node, node)),
        over = sheet.found.filter(f => inside(node, f.node) && f.node.parent);
      const hit = own.find(f => f.part?.role === "text") ?? own[0] ?? over.at(-1);
      if (hit) return hit.id;
    }
    return null;
  };

  private async missing(sheet: Sheet): Promise<string[]> {
    const where = this.where(sheet),
      { read, seen } = sheet,
      now = await this.now.ask<{ page: string[]; webs: Record<string, string> }>("forgeOld.said()"),
      shows = (bit: Bit) => !unseen(bit.holder, bit),
      apart = (bit: Bit) => !!chartAbove(bit.holder) || read.parts.some(p => webHolds(p, bit)),
      lines = read.passages.flatMap(passage =>
        runsOf(passage.bits, bit => shows(bit) && !apart(bit)).flatMap(bits =>
          linesIn(passage, bits),
        ),
      ),
      was = counting(lines.map(line => line.join(""))),
      is = counting(
        this.followers.has(sheet) ? [now.page.join(""), ...Object.values(now.webs)] : now.page,
      ),
      passing = new Set(seen.passing.words.map(folded)),
      left: string[] = [],
      out: string[] = [];
    for (const text of new Set(lines.flat()))
      if (is(text) < was(text)) out.push(`${where}少了字「${short(text)}」`);
    for (const bit of seen.nodes.flatMap(bitsOf)) {
      if (!bit.text.trim() || isHidden(bit) || shows(bit) || apart(bit)) continue;
      if (passing.has(folded(bit.text)) || is(bit.text) > was(bit.text)) continue;
      left.push(bit.text);
    }
    for (const { q, text } of seen.hidden)
      if (!chartAbove(seen.nodes[q]!) && !read.parts.some(p => opens(seen, p, seen.nodes[q]!)))
        left.push(text);
    for (const text of left) {
      const line = `老稿子上看不见的字「${short(text)}」没搬（藏着、透明、在画面外或被裁掉）`;
      if (!sheet.score.notes.includes(line)) sheet.score.notes.push(line);
    }
    for (const node of seen.nodes) {
      if (node.tag !== "img" && node.tag !== "video") continue;
      if (node.tag === "img" && (!node.natural?.[0] || node.attrs.src === NOWHERE)) continue;
      if (!node.laid || !node.m || !meets(regionOf(node.m, node.laid.rect), SLIDE)) continue;
      if (!read.parts.some(p => (p.web && !p.web.shell && holding(p, node)) || p.node === node))
        out.push(
          `${where}少了${node.tag === "img" ? "图片" : "视频"} ${this.keep.called(node.written ?? node.attrs.src ?? "")}`,
        );
    }
    for (const { id, part } of sheet.shown) {
      if (!part?.web) continue;
      const text = now.webs[id] ?? null;
      if (text === null) out.push(`${where}少了网页块 ${id}`);
      else if (text !== (await this.textOf(sheet, part)))
        out.push(`${where}的网页块 ${id} 里多了或少了字：${text.slice(0, 40)}`);
    }
    return out;
  }

  private async textOf(shownOn: Sheet, part: Part): Promise<string> {
    const known = this.spoken.get(part);
    if (known !== undefined) return known;
    const sheet = this.sheets.find(one => one.seen.nodes[part.node.q] === part.node) ?? shownOn;
    await this.openAt(sheet.who);
    await this.old.show(sheet.at, sheet.lang, sheet.presses);
    await this.old.ask("forgeOld.tag()");
    if (sheet.seen.touched.length) await sleep(RUNNING_MS);
    await this.old.ask("forgeOld.rest()");
    const { shell, only, apart } = part.web!,
      number = pageNumberIn(part);
    const text = await this.old.ask<string>(
      shell
        ? `forgeOld.spokenIn(${part.node.q})`
        : `forgeOld.textIn(${(only ?? part.node).q},${JSON.stringify([...apart, ...(number ? [number] : [])].map(one => one.q))})`,
    );
    this.spoken.set(part, text);
    return text;
  }

  private where({ page, lang }: Sheet): string {
    return `第 ${page + 1} 页${this.source.cfg.langs.length > 1 ? `（${lang}）` : ""}`;
  }

  private told(sheet: Sheet): Told {
    const { page, lang, who, seen, shown, score, dirty, presses } = sheet,
      follower = this.followers.get(sheet);
    const of = (role: Part["role"]) => shown.filter(f => f.part?.role === role);
    return {
      page: page + 1,
      name: this.source.pages[page]!.name,
      lang,
      audience: who,
      layoutOf: follower?.base.who ?? who,
      movedPx: three(follower?.moved ?? 0),
      steps: presses.length,
      textOffPx: three(score.lines),
      pixelsAtRest: score.pixels.get(REST) ?? 0,
      pixelsMoving: Object.fromEntries(
        [...score.pixels].filter(([at]) => at !== REST && !at.startsWith("hover")),
      ),
      pixelsHovering: Object.fromEntries(
        [...score.pixels]
          .filter(([at]) => at.startsWith("hover"))
          .map(([at, share]) => {
            const q = Number(at.slice(6));
            return [`${nameOf(seen.nodes[q]!)} ${q}`, share];
          }),
      ),
      web: of("web").map(({ id, node, part }) => ({
        id,
        whole: !node.parent && !part!.web!.only,
        why: part!.web!.why,
      })),
      charts: of("chart").map(({ id }) => id),
      settled: !dirty && score.clean,
      notes: [...score.notes, ...score.off, ...changesLeft(sheet)],
    };
  }

  private report(): void {
    const { pages } = this.source,
      hidden = pages.filter(p => p.hidden).length,
      all = this.sheets.map(sheet => this.told(sheet));
    this.say(
      `转了 ${pages.length} 页${hidden ? `，其中 ${hidden} 页是隐藏的` : ""}。每一页都和老稿子在浏览器里逐块比过：`,
    );
    for (const [k, page] of pages.entries()) {
      const mine = all.filter(one => one.page === k + 1),
        webs = new Map(
          mine.flatMap(one =>
            one.web.map(({ id, whole, why }) => [id, whole ? `整页，${why}` : why] as const),
          ),
        ),
        steps = [...new Set(mine.map(one => one.steps))],
        most = (pick: (one: Told) => number) => Math.max(0, ...mine.map(pick)),
        moving = most(one =>
          Math.max(0, ...Object.values(one.pixelsMoving), ...Object.values(one.pixelsHovering)),
        );
      this.say(
        `第 ${k + 1} 页：${webs.size ? `${webs.size} 处留作网页块（${[...webs].map(([id, why]) => `${id}：${why}`).join("；")}）` : "全是能直接改的块"}。最多差 ${percent(most(one => one.pixelsAtRest))} 的像素${moving ? `，动的时候 ${percent(moving)}` : ""}，字最多偏 ${most(one => one.textOffPx).toFixed(1)} px${most(one => one.steps) ? `。分 ${steps.join(" 或 ")} 下出来` : ""}`,
      );
      const charts = new Set(mine.flatMap(one => one.charts));
      if (charts.size)
        this.say(`  注意：${charts.size} 张图表按数字重画了，数字还能改，样子和老稿子不完全一样`);
      for (const line of new Set([...mine.flatMap(one => one.notes), ...leftOnPage(page)]))
        this.say(`  注意：${line}`);
      if (mine.some(one => !one.settled)) this.say("  注意：这一页有地方对不上，打开看一眼");
    }
    this.notes.push(...leftInDeck(this.source, this.keep));
    for (const line of this.notes) this.say(`注意：${line}`);
  }
}

const PICTURED: Readonly<Record<string, string>> = {
  img: "图片",
  svg: "图形",
  ground: "渐变底",
};
const KIND: Readonly<Record<Exclude<Part["role"], "web">, string>> = {
  text: "字",
  ground: "底色",
  edge: "边线",
  picture: "图片",
  drawing: "图形",
  table: "表格",
  chart: "图表",
};
const unlike = ({ role, block, web }: Part): string =>
  web || role === "web"
    ? web!.why
    : `${KIND[role === "ground" && block.fill === "none" ? "edge" : role]}画出来和老稿子不一样`;

const percent = (share: number): string => `${(share * 100).toFixed(2)}%`;

const leads = (who: readonly string[]): number =>
  Math.min(...who.map(one => (one === CLIENT ? 0 : one === "internal" ? 2 : 1)));

const inward = (item: Item): Item[] => [...(isHerd(item) ? item.items.flatMap(inward) : []), item];
const partsIn = ({ item, inner }: Seat): Part[] => (isHerd(item) ? inner.flatMap(partsIn) : [item]);

const seenBy = (blocks: readonly Raw[], who: readonly string[]): Raw[] =>
  blocks.flatMap(({ for: given, ...block }) =>
    !given || (given as string[]).some(one => who.includes(one)) ? [block] : [],
  );

const squeeze = (text: string): string => text.replace(/\s+/g, "");
const sameLines = (was: readonly Line[], now: readonly LineAt[]): boolean =>
  was.length === now.length && was.every((l, k) => squeeze(l.text) === squeeze(now[k]!.text));
const gapOf = (a: Line, b: LineAt) => ({
  dx: a.x - b.x,
  dy: a.y + a.h / 2 - b.y - b.h / 2,
  dw: a.w - b.w,
  n: [...squeeze(a.text)].length,
});
const worstOf = (gaps: readonly ReturnType<typeof gapOf>[]): number =>
  Math.max(...gaps.map(g => Math.max(Math.abs(g.dx), Math.abs(g.dy), Math.abs(g.dw + g.dx))));
const drift = (was: readonly Line[], now: readonly LineAt[]): number =>
  sameLines(was, now) ? worstOf(was.map((l, k) => gapOf(l, now[k]!))) : LINE_OFF * 2;

const allowed = ([, , w, h]: Rect, share = SHARE): number => Math.max(LEAST, w * h * share);

const badIn = (all: readonly Moment[], reach: Rect): number =>
  all.reduce((sum, [, mark]) => sum + countIn(mark, reach), 0);

const areaOf = ([, , w, h]: Rect): number => w * h;

function countIn({ mask }: Marked, [x, y, w, h]: Rect): number {
  let bad = 0;
  for (let v = Math.max(0, Math.floor(y)); v < Math.min(SLIDE[3], y + h); v++)
    for (let u = Math.max(0, Math.floor(x)); u < Math.min(SLIDE[2], x + w); u++)
      bad += mask[v * SLIDE[2] + u]!;
  return bad;
}

const overlap = ({ region: a }: Part, { region: b }: Part): boolean =>
  a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

const unrest = (mark: Marked, restless: Uint8Array | null): Marked => {
  if (restless) restless.forEach((on, k) => on && (mark.mask[k] = 0));
  return mark;
};

function apartFrom(node: Node): Node | null {
  let up = node;
  while (up.parent && up.parent.step === up.step) up = up.parent;
  return up.parent ? up : null;
}

const MOST_NAMED = 4;

function changesLeft({ misses, items, presses }: Sheet): string[] {
  const reveals = new Set(items.map(stepIn)),
    silent = [...presses.keys()].map(k => k + 1).filter(step => !reveals.has(step)),
    named = (all: Miss[]) => {
      const names = [...new Set(all.map(m => nameOf(m.node)))];
      return `${names.slice(0, MOST_NAMED).join("、")}${names.length > MOST_NAMED ? ` 等 ${names.length} 处` : ""}`;
    },
    by = (middle: boolean) => {
      const out = new Map<string, Miss[]>();
      for (const one of misses)
        if (one.middle === middle) out.set(one.why, [...(out.get(one.why) ?? []), one]);
      return [...out];
    };
  return [
    ...(silent.length
      ? [
          `老稿子的第 ${silent.join("、")} 下没有新东西出来，只变了样子或什么都没变，新稿子里没有这一下`,
        ]
      : []),
    ...by(false).map(
      ([why, all]) => `${named(all)} 出来时的动法搬不过来（${why}），新稿子里换成了相近的出场`,
    ),
    ...by(true).map(
      ([why, all]) =>
        `${named(all)} 在按到一半时的样子搬不过来（${why}），新稿子里一直是按完以后的样子`,
    ),
  ];
}

const folded = (text: string): string =>
  text
    .toUpperCase()
    .normalize("NFKD")
    .replace(/[\s\p{M}\p{Cf}]+/gu, "");
const short = (text: string): string => {
  const said = text.replace(/\s+/g, " ").trim();
  return said.length > MOST_QUOTED ? `${said.slice(0, MOST_QUOTED)}…` : said;
};

function counting(texts: readonly string[]): (one: string) => number {
  const all = texts.map(folded);
  return one => {
    const key = folded(one);
    return key ? all.reduce((sum, text) => sum + text.split(key).length - 1, 0) : 0;
  };
}

const bitsOf = (node: Node): Bit[] => [
  ...node.bits,
  ...node.pseudos.flatMap(p => (p.kind === "marker" ? [] : p.bits)),
];
const isHidden = (bit: Bit): boolean =>
  (bit.pseudo?.style ?? bit.holder.laid?.style)?.visibility === "hidden";

function runsOf(bits: readonly Bit[], kept: (bit: Bit) => boolean): Bit[][] {
  const out: Bit[][] = [[]];
  for (const bit of bits)
    if (kept(bit)) out.at(-1)!.push(bit);
    else out.push([]);
  return out.filter(run => run.length);
}

const pageNumberIn = ({ node, web }: Part): Node | null =>
  (!node.parent && !web!.only && node.kids.find(kid => kid.cls.includes("pgno"))) || null;

function webHolds(part: Part, { holder, pseudo }: Bit): boolean {
  if (!part.web) return false;
  if (part.web.shell) return !!pseudo && holder === part.node;
  const number = pageNumberIn(part);
  return holding(part, holder) && !(number && inside(holder, number));
}

function opens(seen: Seen, part: Part, node: Node): boolean {
  if (!part.web || part.web.shell || !holding(part, node)) return false;
  return (
    seen.touched.some(q => holding(part, seen.nodes[q]!)) ||
    [...seen.hovers.map(h => h.subject), ...seen.motions.map(m => m.q)].some(q =>
      inside(node, seen.nodes[q]!),
    )
  );
}

const chartAbove = (node: Node): boolean => {
  for (let up: Node | null = node; up; up = up.parent) if (up.chart) return true;
  return false;
};

function crowded(parts: readonly Part[]): Read["asks"][number] | null {
  const webs = parts.filter(p => p.web);
  for (const { node } of webs)
    for (let up = node.parent; up?.parent; up = up.parent) {
      if (!up.laid || up.cls.includes("master")) continue;
      const held = parts.filter(p => inside(p.node, up));
      if (held.length > 1 && held.every(p => p.web && stepOf(p) === up.step))
        return { node: up, fate: { way: "whole", why: held.find(p => p.web)!.web!.why } };
      if (held.length > 1) break;
    }
  return null;
}

function splitMaster(items: readonly Item[]): [Item[], Item[]] {
  const above = items.filter(item => inMaster(item.node));
  return [above, items.filter(item => !above.includes(item))];
}

function commonest(lists: readonly Raw[][]): Raw[] {
  const seen = new Map<string, { list: Raw[]; n: number }>();
  for (const list of lists) {
    const key = JSON.stringify(list),
      row = seen.get(key) ?? seen.set(key, { list, n: 0 }).get(key)!;
    if (list.length) row.n++;
  }
  return [...seen.values()].toSorted((a, b) => b.n - a.n)[0]?.list ?? [];
}

function titleOf(seen: Seen): string {
  const node =
      seen.nodes.find(n => n.cls.includes("ttl")) ?? seen.nodes.find(n => /^h[12]$/.test(n.tag)),
    said = node
      ? seen.nodes
          .filter(n => inside(n, node))
          .flatMap(n => n.bits)
          .toSorted((a, b) => a.seq - b.seq)
          .map(b => b.text)
          .join("")
      : "";
  return said.replace(/\s+/g, " ").trim();
}

export async function fromHtml(
  root: string,
  deck: string,
  title: string | undefined,
  say: Say,
): Promise<Done> {
  const scratch = workDir("deck-from-html-");
  try {
    const stage = join(scratch.path, "stage");
    mkdirSync(stage);
    const source = openOld(root, stage),
      chrome = Chrome.within(scratch.path);
    try {
      const old = await Eye.open(chrome),
        now = await Eye.open(chrome);
      return await new Conversion(source, deck, scratch.path, old, now, title, say).run();
    } finally {
      await chrome.close();
    }
  } finally {
    scratch.close(false);
  }
}
