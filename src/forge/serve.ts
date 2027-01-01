import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { BadRequest, BrokenFile, DeckError, plainMessage } from "../deck/error.ts";
import {
  KEPT_AFTER_RESTORE,
  KEPT_AFTER_TAKE,
  KEPT_AT_BUILD,
  KEPT_AT_PAGE_SAVE,
} from "../deck/archive.ts";
import { assetsIn, keepIn } from "../deck/assets.ts";
import { reviewFile, write } from "../deck/edit.ts";
import { fontFaces } from "../deck/fonts.ts";
import { dump, isObj, parse, type Json, type Obj } from "../deck/json.ts";
import { pageName } from "../deck/names.ts";
import { Conflict } from "../deck/pages.ts";
import { textAt } from "../deck/read.ts";
import {
  askedAs,
  elsewhere,
  json,
  lanIp,
  LOCAL,
  reply,
  sameStamps,
  sha1,
  stamps,
  WRONG_ADDRESS,
} from "../deck/serve.ts";
import { differs, keptOn, legibly, snapshot, UnreadableArchive, whyNoArchive } from "./archive.ts";
import { askedOf, hand, noteLayout, overview, repliesNow, rev, unchecked } from "./asks.ts";
import { gather, lend, unload } from "./bring.ts";
import { build, drawer, fileHtml } from "./build.ts";
import { versionList } from "./audience.ts";
import { check } from "./check.ts";
import { staysOf } from "./copies.ts";
import { DECK_FILE, loadDeck, type Deck, type Json as ForgeJson, type Raw } from "./deck.ts";
import { type Beside, Contents, Drawing, revsOf, type Seen } from "./drawn.ts";
import {
  deckRaw,
  type Done,
  edit,
  bookNow,
  editState,
  findAll,
  HISTORY,
  listing,
  groupsShown,
  takesTold,
  pageState,
  preview,
  readHistory,
  redo,
  replaceAll,
  seenRaws,
  Shown,
  storeAsset,
  undo,
  undoAsk,
  type Undone,
  whyNotDelete,
} from "./edit.ts";
import { decisionOn } from "./decided.ts";
import { followed } from "./follow.ts";
import { askedAt, Exporter, orderIn, packingIn } from "./export.ts";
import { frameOf } from "./frame.ts";
import { drop, eachHeld, heldIds } from "./held.ts";
import { NotImported, requireImported } from "./import.ts";
import { numbersRead } from "./kept.ts";
import { COMPONENTS, LOOKS, SAMPLES } from "./kit.ts";
import { piecesFrom } from "./kitfit.ts";
import { Lent } from "./lent.ts";
import { listed, nameKept, nameNow, refsListed, snapshotOf } from "./named.ts";
import { KEPT_AT_NAMING } from "./naming.ts";
import { noteDiff } from "./note-diff.ts";
import type { Packing } from "./order.ts";
import { changedHere, originOf, signed } from "./pack.ts";
import { fontsIn, nothing, Past } from "./past.ts";
import { restore } from "./restore.ts";
import { sentFrom } from "./sent.ts";
import {
  isOpen,
  preview as previewTheirs,
  receive,
  standingOf,
  take,
  treeSent,
  waiting,
} from "./take.ts";
import { recordFiles, variantFiles, variantIn } from "./variants.ts";
import { readyStills, stillsHeld, stillsWaiting } from "./stills.ts";
import { checkWeb, readyWeb, webSource, webSourceOf } from "./webblock.ts";
import { htmlIn } from "./webfile.ts";
import { htmlAt, webState } from "./webtext.ts";

type Stamp = Map<string, string>;
type Look = (root: string) => Promise<string[]>;

const quiet = () => {};
const STILLS_A_ROUND = 16;
const withSomeStills = (deck: Deck) => readyWeb(deck, STILLS_A_ROUND);
const refusal = (e: DeckError) => ({
  error: e.message,
  ...(e instanceof UnreadableArchive && { git: e.git }),
});
const PAUSE = 300;
const WRITES = [
  "/api/edit",
  "/api/undo",
  "/api/redo",
  "/api/replace",
  "/api/find",
  "/api/preview",
  "/api/asset",
  "/api/bring",
  "/api/ask",
  "/api/archive/restore",
  "/api/archive/name",
  "/api/receive",
  "/api/take",
  "/api/received/drop",
];
const EXPORTS = ["/api/export", "/api/export/reveal", "/api/export/changes"];
const ARCHIVED = [
  "/api/archives",
  "/api/archive/view",
  "/api/archive/page",
  "/api/archive/compare",
  "/api/archive/cuts",
];
const RECEIVED = [
  "/api/received",
  "/api/received/page",
  "/api/received/view",
  "/api/received/decision",
];
const NOT_NEAR = { error: "只在这台电脑上、用 127.0.0.1 或 localhost 打开才能看" };

function sources(root: string): Stamp {
  const folder = join(root, "pages");
  const pages = existsSync(folder)
    ? readdirSync(folder)
        .filter(f => f.endsWith(".forge"))
        .map(f => join(folder, f))
    : [];
  pages.push(...recordFiles(root).map(f => join(root, f)));
  const assets = assetsIn(root).files.map(path => join(root, path));
  return stamps([join(root, "deck.json"), join(root, DECK_FILE), ...pages, ...assets]);
}

function besideNow(root: string): Beside {
  const groups = groupsShown(root),
    files = variantFiles(root);
  return {
    groups,
    raws: new Map(
      files.length
        ? [...bookNow(root).values()].flatMap(({ file, raw }) =>
            files.includes(file) ? [[file, raw] as const] : [],
          )
        : [],
    ),
  };
}

function idsIn(blocks: readonly Raw[], out = new Set<string>()): Set<string> {
  for (const b of blocks) {
    if (typeof b.id === "string") out.add(b.id);
    if (Array.isArray(b.group)) idsIn(b.group as Raw[], out);
  }
  return out;
}

function where(deck: Deck, state: Json): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const pages = isObj(state) && isObj(state.pages) ? state.pages : {};
  for (const [name, p] of Object.entries(pages)) {
    const page = deck.pages.find(x => x.name === name);
    for (const m of isObj(p) && Array.isArray(p.marks) ? p.marks : []) {
      if (!isObj(m) || !isObj(m.at) || typeof m.id !== "string") continue;
      const lang = typeof m.lang === "string" ? m.lang : "";
      const side = page?.sides.get(lang);
      const layout = page?.layout ? deck.layouts.get(page.layout) : undefined;
      const under = page?.master
        ? [
            ...(layout?.master === false ? [] : (deck.master.blocks.get(lang) ?? [])),
            ...(layout?.blocks.get(lang) ?? []),
          ]
        : [];
      const ids = side ? idsIn([...under, ...side.blocks]) : new Set<string>();
      out[m.id] = typeof m.at.e === "string" && ids.has(m.at.e) ? m.at.e : null;
    }
  }
  return out;
}

function undone(root: string, shown: Shown, body: ForgeJson): ReturnType<typeof undo> {
  if (!isObj(body as Json) || (body as Raw).ask === undefined) {
    const { id, batch } = isObj(body as Json) ? (body as Raw) : ({} as Raw),
      { applied } = readHistory(root),
      change =
        typeof id === "string"
          ? applied.find(one => one.id === id)
          : batch === undefined
            ? applied.at(-1)
            : undefined;
    return followed(root, shown, change, () => undo(root, shown, body));
  }
  const { ask, by = "" } = body as Raw;
  if (typeof ask !== "string" || typeof by !== "string")
    throw new BadRequest("ask 要写那一句话的编号，by 要写成文字");
  const asked = askedOf(root, ask),
    done = undoAsk(root, shown, asked, by),
    stays = staysOf(root, asked);
  return stays === undefined ? done : { ...done, stays };
}

const redone = (root: string, shown: Shown): Done =>
  followed(root, shown, readHistory(root).undone.at(-1), () => redo(root, shown));

function foreign(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return true;
  const origin = req.headers.get("origin");
  return origin !== null && origin !== new URL(req.url).origin;
}

function sealed(page: Response): Response {
  page.headers.set("Content-Security-Policy", "sandbox allow-scripts allow-popups");
  return page;
}

export class ForgeService {
  private seen: Stamp = new Map();
  private error = "";
  private fonts = "";
  private drawing = Drawing.none;
  private readonly contents: Contents;
  private line: Promise<unknown> = Promise.resolve();
  private readonly shown: Shown;
  private readonly past: Past;
  private pending = false;
  private paused: Promise<unknown> = Promise.resolve();
  private made = 0;
  private looking = false;
  private filling = false;
  private readonly lent: Lent;
  private readonly exporter = new Exporter();
  private readonly sending: Past;
  private readonly theirs: Past;
  private readonly joined: Past;
  private readonly review: string;
  private readonly index: string;

  constructor(
    readonly root: string,
    private readonly look: Look | null = null,
  ) {
    this.past = new Past(root);
    this.sending = new Past(root);
    this.theirs = new Past(root, nothing);
    this.joined = new Past(root, fontsIn);
    this.shown = new Shown(root);
    this.lent = new Lent(root);
    this.contents = new Contents(root);
    this.review = join(root, "review");
    this.index = join(root, "index.html");
  }

  private serial<T>(job: () => Promise<T> | T): Promise<T> {
    const run = this.line.then(job);
    this.line = run.catch(quiet);
    return run;
  }

  private indexMtime(): string {
    return String(statSync(this.index, { bigint: true }).mtimeNs);
  }

  private wrote(files: readonly string[]): void {
    const paths = files.map(f => join(this.root, f));
    paths.forEach(p => this.seen.delete(p));
    for (const [p, v] of stamps(paths)) this.seen.set(p, v);
    this.pending = true;
    const last = ++this.made;
    this.paused = Bun.sleep(PAUSE)
      .then(() => this.serial(() => (last === this.made ? this.catchUp() : undefined)))
      .catch(quiet);
  }

  private async catchUp(): Promise<void> {
    if (!this.pending) return;
    this.pending = false;
    await this.rebuildNow(
      sameStamps(sources(this.root), this.seen) ? KEPT_AT_PAGE_SAVE : KEPT_AT_BUILD,
    );
  }

  private async rested(): Promise<void> {
    for (let last: Promise<unknown> | null = null; last !== this.paused;) {
      last = this.paused;
      await last;
    }
  }

  private async rebuildNow(keptAt = KEPT_AT_BUILD): Promise<unknown> {
    const before = sources(this.root);
    let failed: unknown = null;
    try {
      const files = [...before.keys()]
          .map(p => relative(this.root, p))
          .filter(f => f.endsWith(".forge")),
        revs = revsOf(this.root, files);
      const { deck, info, written } = await build(
        this.root,
        quiet,
        keptAt,
        this.filling ? checkWeb : withSomeStills,
      );
      this.fonts = info.fonts;
      this.error = "";
      for (const [p, v] of stamps(written.map(f => join(this.root, f)))) before.set(p, v);
      const beside = besideNow(this.root),
        { fonts } = deck.config;
      if (beside.raws.size && fonts.length)
        this.fonts = await fontFaces(
          this.root,
          textAt(this.index) + JSON.stringify([...beside.raws.values()]),
          fonts,
        );
      const whole = Object.fromEntries(
        Object.entries({ ...revs, ...revsOf(this.root, written) }).filter(
          ([file]) => !variantIn(file) || beside.raws.has(file),
        ),
      );
      this.drawing = Drawing.of(
        deck,
        info,
        whole,
        path => this.contents.of(path, before.get(join(this.root, path))),
        beside,
      );
      if (!this.filling && stillsWaiting(deck)) void this.fill();
    } catch (e) {
      failed = e;
      const said = plainMessage(e);
      if (said === null) console.error(e);
      this.error = said ?? `拼装出错了：${e instanceof Error ? e.message : String(e)}`;
    }
    this.seen = before;
    return failed;
  }

  private async fill(): Promise<void> {
    this.filling = true;
    try {
      for (let deck = loadDeck(this.root); stillsWaiting(deck); deck = loadDeck(this.root)) {
        const had = stillsHeld(deck);
        await readyStills(deck, STILLS_A_ROUND);
        if (stillsHeld(deck) !== had || !stillsWaiting(deck))
          await this.serial(() => this.rebuildNow(KEPT_AT_PAGE_SAVE));
      }
    } catch (e) {
      if (!(e instanceof DeckError)) console.error(e);
    } finally {
      this.filling = false;
    }
  }

  async start(): Promise<void> {
    const failed = await this.serial(() => this.rebuildNow());
    if (failed instanceof NotImported || (this.error && !existsSync(this.index)))
      throw new DeckError(this.error);
    if (this.error) console.log(`注意，拼装失败，先放上一次拼好的 index.html：${this.error}`);
  }

  async fresh(): Promise<void> {
    await this.rested();
    await this.serial(() =>
      sameStamps(sources(this.root), this.seen) ? undefined : this.rebuildNow(),
    );
  }

  private async lookOver(): Promise<void> {
    if (!this.look || this.looking) return;
    const { ids, changed } = unchecked(this.root);
    if (!changed) return noteLayout(this.root, ids, []);
    this.looking = true;
    try {
      noteLayout(this.root, ids, await this.look(this.root));
    } catch (e) {
      noteLayout(
        this.root,
        ids,
        [],
        plainMessage(e) ?? `查版面出错了：${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      this.looking = false;
    }
  }

  private commentsRev(): string {
    const f = join(this.review, "comments.json");
    return existsSync(f) ? sha1(readFileSync(f)) : "";
  }

  private reviewRev(others = rev(this.root)): string {
    return this.commentsRev() + (others && `.${others}`);
  }

  private listRev(): string {
    const records = [HISTORY, join("review", "done.json")].map(f => join(this.root, f));
    return sha1(
      JSON.stringify([refsListed(this.root), [...stamps(records)], [...this.seen].sort()]),
    );
  }

  private reviewState(): Response {
    try {
      const state = reviewFile(this.root, "comments.json");
      let found: Record<string, string | null> = {};
      try {
        found = where(loadDeck(this.root), state);
      } catch (e) {
        if (!(e instanceof DeckError)) throw e;
      }
      return json(200, {
        state,
        rev: this.reviewRev(),
        done: reviewFile(this.root, "done.json"),
        replies: repliesNow(this.root),
        where: found,
        ai: overview(this.root),
        numbers: numbersRead(this.root),
      });
    } catch (e) {
      if (e instanceof BrokenFile) return json(409, { error: e.message });
      throw e;
    }
  }

  private async putReview(req: Request): Promise<Response> {
    let data: Json;
    try {
      data = parse(await req.text());
    } catch (e) {
      if (e instanceof SyntaxError)
        return reply(400, `请求里的内容不对：${e.message}`, "text/plain; charset=utf-8");
      throw e;
    }
    return this.serial(() => {
      if (!isObj(data)) throw new BadRequest("要的是一个 JSON 对象");
      const body = data as Obj;
      const [seen, others] = typeof body.rev === "string" ? body.rev.split(".") : [];
      if ("rev" in body && seen !== this.commentsRev())
        return json(409, { error: "批注在别的标签里改过了" });
      if (!("state" in body) || typeof body.md !== "string")
        throw new BadRequest("要有 state 和 md");
      keepIn(this.root, ["review/comments.json", "review/review.md"]);
      mkdirSync(this.review, { recursive: true });
      write(join(this.review, "comments.json"), dump(body.state!, { indent: 2 }) + "\n");
      write(join(this.review, "review.md"), body.md);
      return json(200, {
        rev: seen === undefined ? this.reviewRev() : this.reviewRev(others ?? ""),
      });
    }).catch(e => {
      if (e instanceof BadRequest) return json(400, { error: `请求里的内容不对：${e.message}` });
      throw e;
    });
  }

  private async answer(
    req: Request,
    job: (body: ForgeJson) => object | Promise<object>,
  ): Promise<Response> {
    let body: ForgeJson;
    try {
      body = JSON.parse((await req.text()) || "null");
    } catch (e) {
      if (e instanceof SyntaxError) return json(400, { error: `请求里的内容不对：${e.message}` });
      throw e;
    }
    return this.told(() => job(body));
  }

  private async told(job: () => object | Promise<object>): Promise<Response> {
    try {
      return json(200, (await job()) as Obj);
    } catch (e) {
      if (e instanceof Conflict) return json(409, { error: e.message, current: e.current });
      if (e instanceof BrokenFile) return json(409, { error: e.message });
      if (e instanceof BadRequest) return json(400, { error: `请求里的内容不对：${e.message}` });
      if (e instanceof DeckError) return json(409, refusal(e));
      const said = plainMessage(e);
      if (said === null) throw e;
      return json(500, { error: said });
    }
  }

  private takeBack(srcs: readonly string[]): { gone: string[] } {
    const gone = this.lent.drop(srcs);
    if (gone.length) this.wrote(gone);
    return { gone };
  }

  private changeSource(
    req: Request,
    job: (body: ForgeJson) => object | Promise<object>,
  ): Promise<Response> {
    return this.answer(req, body => this.serial(() => job(body)));
  }

  private onceRebuilt(
    req: Request,
    job: (body: ForgeJson) => object | Promise<object>,
  ): Promise<Response> {
    return this.changeSource(req, async body => {
      await this.catchUp();
      return job(body);
    });
  }

  private written<
    T extends { file?: string; files?: string[]; made?: string[]; moves?: Record<string, string> },
  >(done: T): T {
    this.wrote([
      ...(done.files ?? []),
      ...(done.made ?? []),
      ...(done.file === undefined ? [] : [done.file]),
      ...Object.entries(done.moves ?? {}).flat(),
    ]);
    return Object.assign(done, { variants: groupsShown(this.root) });
  }

  private async rewound<T extends Done | Undone>(
    done: T,
    keptAt = KEPT_AT_PAGE_SAVE,
  ): Promise<object> {
    if (!("change" in done) || !["restore", "take"].includes(done.change?.op ?? ""))
      return this.written(done);
    await this.rebuildNow(keptAt);
    return { ...done, reload: true };
  }

  private async archived(url: URL): Promise<Response> {
    const id = url.searchParams.get("id") ?? "",
      path = url.pathname,
      page = url.searchParams.get("name") ?? "";
    let rev = {};
    try {
      await this.rested();
      return await this.serial(async () => {
        if (path === "/api/archive/view")
          return sealed(
            reply(200, await this.past.view(snapshot(this.root, id)), "text/html; charset=utf-8"),
          );
        if (path === "/api/archive/page")
          return json(200, await this.past.apart(snapshot(this.root, id), page));
        if (path === "/api/archive/compare") {
          const tree = snapshot(this.root, id),
            found = differs(this.root, tree);
          return json(200, {
            id,
            ts: keptOn(this.root, id),
            ...found,
            notes: noteDiff(this.root, tree, found.pages),
          });
        }
        if (path === "/api/archive/cuts") {
          const at = snapshotOf(this.root, id),
            { config, langs } = await this.past.deck(snapshot(this.root, at.id));
          return json(200, { at, versions: versionList(config.versions), langs } as unknown as Obj);
        }
        rev = { listed: this.listRev() };
        const kept = await legibly(() => {
          const unavailable = whyNoArchive(this.root);
          return {
            unavailable,
            timeline: unavailable ? [] : listed(this.root),
            received: unavailable ? [] : this.waiting(),
          };
        });
        return json(200, { ...rev, ...kept } as Obj);
      });
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      return path === "/api/archive/view"
        ? reply(409, e.message, "text/plain; charset=utf-8")
        : json(409, { ...refusal(e), ...rev });
    }
  }

  private waiting(): object[] {
    const { held: all, unread } = eachHeld(this.root, "received");
    if (!all.length && !unread.length) return [];
    const given = heldIds(this.root, "given");
    try {
      return waiting(this.root).map(({ id, by, ts, title, whole, rows, stuck }) => {
        const started = given.has(id)
          ? []
          : all.filter(({ header }) => header.base === id).map(({ header }) => signed(header.by));
        return {
          id,
          by,
          ts,
          title,
          whole,
          open: rows.filter(isOpen).length,
          ...(stuck !== null && { stuck }),
          ...(started.length && { started }),
        };
      });
    } catch (e) {
      if (!(e instanceof BrokenFile)) throw e;
      return [];
    }
  }

  private drops(body: ForgeJson): object {
    const { id } = isObj(body as Json) ? (body as Raw) : ({} as Raw);
    if (typeof id !== "string") throw new BadRequest("要写 id：哪一份");
    drop(this.root, id);
    return {};
  }

  private async takes(body: ForgeJson): Promise<object> {
    const took = await take(this.root, this.past, body, this.shown);
    if (took.changes.some(change => change.take?.side === "theirs"))
      await this.rebuildNow(KEPT_AFTER_TAKE);
    return { ...took, reload: true };
  }

  private async received(url: URL): Promise<Response> {
    const id = url.searchParams.get("id") ?? "",
      item = url.searchParams.get("item") ?? "",
      after = url.searchParams.get("after") ?? undefined;
    if (url.pathname === "/api/received")
      return this.told(() => this.serial(() => standingOf(this.root, id)));
    if (url.pathname === "/api/received/page")
      return sealed(
        await this.told(() =>
          this.serial(async () => ({
            ...(await previewTheirs(this.root, this.joined, id, item, after)),
            pages: this.joined.names(),
          })),
        ),
      );
    if (url.pathname === "/api/received/decision")
      return this.told(() => this.serial(() => ({ id: decisionOn(this.root, id, item) })));
    try {
      return sealed(
        reply(
          200,
          await this.serial(() => this.theirs.view(treeSent(this.root, id))),
          "text/html; charset=utf-8",
        ),
      );
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      return reply(409, e.message, "text/plain; charset=utf-8");
    }
  }

  private async called(body: ForgeJson): Promise<object> {
    const { name, id, was } = isObj(body as Json) ? (body as Raw) : ({} as Raw);
    if (
      typeof name !== "string" ||
      (id !== undefined && typeof id !== "string") ||
      (was !== undefined && typeof was !== "string")
    )
      throw new BadRequest("要写 name：这份存档的名字");
    if (id !== undefined) return nameKept(this.root, id, name, was);
    await this.catchUp();
    return nameNow(
      this.root,
      name,
      async () => ((await this.rebuildNow(KEPT_AT_NAMING)) === null ? null : this.error),
      "在那一份上点「改名」",
    );
  }

  private page(file: string): object {
    const { rev, raw } = pageState(this.root, file, this.shown);
    return { ...fileHtml(this.root, file), file, rev, raw };
  }

  private since(body: ForgeJson): object {
    const given = (key: string) =>
      isObj(body as Json) && isObj((body as Obj)[key])
        ? ((body as Obj)[key] as Record<string, string>)
        : {};
    const seen: Seen = {
        revs: given("revs"),
        files: given("files"),
        web: given("web"),
        stills: given("stills"),
      },
      files = this.drawing.changedSince(seen, pageName);
    const texts = files.map(changed => ({
        ...changed,
        ...pageState(this.root, changed.file, this.shown),
      })),
      draw = files.length ? drawer(loadDeck(this.root)) : null;
    const drawn = ({ file }: { file: string }) => {
      if (!variantIn(file)) return [draw!(file)];
      try {
        return [fileHtml(this.root, file)];
      } catch (e) {
        if (!(e instanceof DeckError)) throw e;
        return [];
      }
    };
    return {
      drawn: this.drawing.drawn,
      changed: texts.flatMap(text => drawn(text).map(html => ({ ...html, ...text }))),
      web: this.drawing.webSince(seen),
    };
  }

  private async exportAt(id: string, body: ForgeJson): Promise<object> {
    await this.rested();
    return this.serial(async () => {
      this.exporter.requireIdle();
      const over = () => this.sending.close();
      try {
        const sent = await sentFrom(this.sending, this.root, id);
        return this.exporter.start(sent, orderIn(sent, body), over);
      } catch (e) {
        over();
        throw e;
      }
    });
  }

  private async packs(packing: Packing): Promise<object> {
    this.exporter.requireIdle();
    await this.fresh();
    return new Promise((started, failed) => {
      this.serial(
        () => new Promise<void>(over => started(this.exporter.pack(this.root, packing, over))),
      ).catch(failed);
    });
  }

  private async export(body: ForgeJson): Promise<object> {
    const packing = packingIn(body);
    if (packing) return this.packs(packing);
    const at = askedAt(body);
    if (at !== undefined) return this.exportAt(at, body);
    await this.fresh();
    return this.serial(() => {
      const deck = loadDeck(this.root);
      requireImported(deck);
      return this.exporter.start({ deck }, orderIn({ deck }, body));
    });
  }

  private copyOf(): object | null {
    try {
      const origin = originOf(this.root);
      return origin && { by: signed(origin.by), ts: origin.ts };
    } catch (e) {
      if (!(e instanceof BrokenFile)) throw e;
      return null;
    }
  }

  private kit(name: string | null): object {
    if (name === null)
      return {
        components: COMPONENTS.map(({ name, title }) => ({ name, title: title.zh })),
        looks: LOOKS.map(({ name, title, colors }) => ({ name, title: title.zh, colors })),
        samples: SAMPLES.map(({ name, title }) => ({ name, title })),
      };
    const component = COMPONENTS.find(c => c.name === name);
    if (!component) throw new DeckError(`没有叫「${name}」的组件，重新打开组件列表再挑`);
    const blocks = piecesFrom(deckRaw(this.root), component);
    return { blocks, size: frameOf(Object.values(blocks)[0]![0]!)!.slice(2) };
  }

  async handle(req: Request, ip: string, lan = false): Promise<Response> {
    if (!URL.canParse(req.url)) return json(400, { error: WRONG_ADDRESS });
    const url = new URL(req.url),
      path = url.pathname,
      asked = askedAs(req, lan);
    if (asked === "elsewhere") return elsewhere(path);
    const local = LOCAL.has(ip),
      near = local && asked === "loopback";
    if (req.method !== "GET" && foreign(req))
      return json(403, { error: "别的网站不能改这份稿子，只有这个审稿页能改" });
    if (req.method === "PUT" && path === "/api/review") return this.putReview(req);
    if (req.method === "POST" && !local && WRITES.includes(path))
      return json(403, { error: "只能在开着这个服务的那台电脑上改。这里能看、能提意见" });
    if (req.method === "POST" && WRITES.includes(path) && !near)
      return json(403, { error: "要用 127.0.0.1 或 localhost 打开才能改。这里能看、能提意见" });
    if (EXPORTS.includes(path) && !near)
      return json(403, {
        error: "只能在开着这个服务的那台电脑上、用 127.0.0.1 或 localhost 打开时导出",
      });
    if (req.method === "POST" && path === "/api/export")
      return this.answer(req, body => this.export(body));
    if (req.method === "POST" && path === "/api/export/reveal")
      return this.answer(req, () => this.exporter.reveal());
    if (req.method === "POST" && path === "/api/edit")
      return this.changeSource(req, body => {
        const done = edit(this.root, body, this.shown);
        if (done.change?.op === "page-copy")
          Object.assign(
            done.revs!,
            Object.fromEntries(
              variantFiles(this.root, pageName(done.file)).map(file => [
                file,
                pageState(this.root, file, this.shown).rev,
              ]),
            ),
          );
        return {
          ...(done.change === null ? done : this.written(done)),
          raws: seenRaws(this.shown, done),
        };
      });
    if (req.method === "POST" && path === "/api/preview")
      return this.changeSource(req, body => {
        const { given, pages, spare, webs, ...seen } = preview(this.root, body, this.shown);
        const drawn = seen.failed
          ? {}
          : fileHtml(
              this.root,
              seen.file,
              given,
              pages.map(f => basename(f)),
              spare,
            );
        const web = Object.fromEntries(
          [...webs].map(([path, html]) => [path, webSourceOf(this.root, path, html)]),
        );
        return { ...drawn, ...seen, raws: Object.fromEntries(given), web };
      });
    if (req.method === "POST" && path === "/api/asset")
      return this.changeSource(req, body => {
        if (isObj(body) && Array.isArray(body.drop))
          return this.takeBack(body.drop.filter(src => typeof src === "string"));
        const from = Date.now(),
          { src } = storeAsset(this.root, body);
        this.lent.hold(statSync(join(this.root, src)).birthtimeMs >= from ? [src] : [], [src]);
        this.wrote([src]);
        return { src };
      });
    if (req.method === "POST" && path === "/api/bring")
      return this.answer(req, async body => {
        const haul = await gather(this.root, body);
        return this.serial(() => {
          const { blocks, made, used } = unload(this.root, haul);
          if (made.length) this.wrote(made);
          return { blocks, files: this.lent.hold(made, used) };
        });
      });
    if (req.method === "POST" && path === "/api/ask")
      return this.onceRebuilt(req, body => ({
        ask: hand(this.root, body),
        ...overview(this.root),
      }));
    if (req.method === "POST" && path === "/api/undo")
      return this.onceRebuilt(req, body => this.rewound(undone(this.root, this.shown, body)));
    if (req.method === "POST" && path === "/api/redo")
      return this.onceRebuilt(req, () => this.rewound(redone(this.root, this.shown)));
    if (req.method === "POST" && path === "/api/archive/restore")
      return this.onceRebuilt(req, async body =>
        this.rewound(await restore(this.root, this.past, body, this.shown), KEPT_AFTER_RESTORE),
      );
    if (req.method === "POST" && path === "/api/receive") {
      const file = new Uint8Array(await req.arrayBuffer());
      return this.told(() => this.serial(() => receive(this.root, file)));
    }
    if (req.method === "POST" && path === "/api/take")
      return this.onceRebuilt(req, body => this.takes(body));
    if (req.method === "POST" && path === "/api/received/drop")
      return this.changeSource(req, body => this.drops(body));
    if (req.method === "POST" && path === "/api/archive/name")
      return this.changeSource(req, body => this.called(body));
    if (req.method === "POST" && path === "/api/replace")
      return this.onceRebuilt(req, body => {
        const done = replaceAll(this.root, body, this.shown);
        return done.files.length ? this.written(done) : done;
      });
    if (req.method === "POST" && path === "/api/find")
      return this.changeSource(req, body => findAll(this.root, body, this.shown));
    if (req.method === "POST" && path === "/api/since") {
      await this.fresh();
      return this.changeSource(req, body => this.since(body));
    }
    if (req.method !== "GET") return reply(404, "not found", "text/plain");
    if (path === "/" || path === "/index.html")
      return reply(
        200,
        Buffer.concat([
          readFileSync(this.index),
          Buffer.from(
            `<script>Object.assign(window.DECK,${JSON.stringify({ servedMtime: this.indexMtime(), drawn: this.drawing.drawn }).replaceAll("<", "\\u003c")})</script>\n`,
          ),
        ]),
        "text/html; charset=utf-8",
      );
    if (path === "/api/review") return this.reviewState();
    if (path === "/api/edit")
      return this.changeSource(req, () =>
        legibly(() => ({
          ...editState(this.root, this.shown),
          local: near,
          mustKeep: near ? whyNotDelete(this.root) : "",
          copy: near ? this.copyOf() : null,
        })),
      );
    if (path === "/api/webs") {
      if (!near) return json(403, NOT_NEAR);
      const files = htmlIn(this.root),
        file = url.searchParams.get("file");
      if (file === null) return json(200, { files });
      if (!files.includes(file)) return json(404, { error: `找不到 ${file}` });
      return this.told(() => {
        if (!url.searchParams.has("raw")) return { source: webSource(this.root, file) };
        const html = htmlAt(this.root, file);
        return { ...webState(file, html), html };
      });
    }
    if (path === "/api/export") return json(200, this.exporter.now() as Obj);
    if (path === "/api/export/changes")
      return this.told(() => this.serial(() => changedHere(this.root)));
    if (path === "/api/kit")
      return this.answer(req, () => this.kit(url.searchParams.get("component")));
    if (path === "/api/lend")
      return near
        ? this.answer(req, () => lend(this.root, url.searchParams.get("file") ?? ""))
        : json(403, { error: "只在这台电脑上能拿" });
    if (path === "/api/changes")
      return this.changeSource(req, () => ({ ...listing(this.root), local: near }));
    if (path === "/api/takes") return this.changeSource(req, () => takesTold(this.root));
    if (ARCHIVED.includes(path)) return near ? this.archived(url) : json(403, NOT_NEAR);
    if (RECEIVED.includes(path)) return near ? this.received(url) : json(403, NOT_NEAR);
    if (path === "/api/page")
      return this.onceRebuilt(req, () => this.page(url.searchParams.get("file") ?? ""));
    if (path === "/api/fonts") return reply(200, this.fonts, "text/css; charset=utf-8");
    if (path === "/api/mtime") {
      await this.fresh();
      void this.lookOver();
      const mtime = this.indexMtime();
      return json(200, {
        mtime,
        error: this.error,
        fonts: sha1(this.fonts),
        review: this.reviewRev(),
        ...(near && url.searchParams.has("listed") && { listed: this.listRev() }),
      });
    }
    return reply(404, "not found", "text/plain");
  }
}

export async function serve(root: string, port: number, lan: boolean): Promise<void> {
  const service = new ForgeService(root, deck => check(deck, null, quiet));
  await service.start();
  try {
    Bun.serve({
      hostname: lan ? "0.0.0.0" : "127.0.0.1",
      port,
      idleTimeout: 0,
      development: false,
      fetch: (req, server) => service.handle(req, server.requestIP(req)?.address ?? "", lan),
      error: e => {
        const said = plainMessage(e);
        console.error(said ?? e);
        return reply(500, said ?? "出错了", "text/plain; charset=utf-8");
      },
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "EADDRINUSE")
      throw new DeckError(`端口 ${port} 已经有程序在用，换一个：--port 9000`);
    throw e;
  }
  console.log(`审稿地址：http://127.0.0.1:${port}/`);
  if (lan) console.log(`同一个网络里的其他设备：http://${await lanIp()}:${port}/`);
  console.log(
    "意见存在 review/ 里。改了 deck.forge、pages/、assets/、deck.json，开着的页面会自己换上改过的那几页。按 Ctrl+C 停。",
  );
  for (const end of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(end, () => process.exit(0));
}
