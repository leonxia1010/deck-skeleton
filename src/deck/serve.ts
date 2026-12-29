import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isIP } from "node:net";
import { hostname, tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { roundInt, SPACE, strip, truthy } from "../python.ts";
import { parseArgs } from "./args.ts";
import * as archive from "./archive.ts";
import { ArchiveError } from "./archive.ts";
import { assetsIn, keepIn, linkedOut } from "./assets.ts";
import { main as build, readText, workPage } from "./build.ts";
import { inspect } from "./check.ts";
import { byCodePoint, codePoints, WORD_CHARS } from "./chars.ts";
import { exportName, GRID_KEYS, outputName, readConfig, readRaw, type Config } from "./config.ts";
import * as edit from "./edit.ts";
import { BadRequest, BrokenFile, DeckError, plainMessage, UsageError } from "./error.ts";
import { asText, dump, isObj, parse, type Json, type Obj } from "./json.ts";
import {
  bringBack,
  Conflict,
  deletedIn,
  namesTaken,
  type From,
  type PageOps,
  type Want,
} from "./pages.ts";
import { textAt } from "./read.ts";

type Stamp = Map<string, string>;
type Token = string;
type Asked = "loopback" | "network" | "elsewhere";
type State = {
  seen: Stamp;
  builds: Map<string, Token[] | null>;
  pending: Token[];
  fonts: string;
  error: string;
  n: number;
};
type Body = Parameters<typeof dump>[0];
type Action = (data: Obj) => Promise<Body>;
type Format = (typeof FORMATS)[number];
type Job = {
  format: Format;
  version: string;
  lang: string;
  started: number;
  state: "running" | "done" | "failed";
  file: string;
  onlyOurs: boolean;
  error: string;
};

class BuildFailed extends DeckError {}

class ExportRefused extends DeckError {}

export const WRONG_ADDRESS = "打开的地址不对。用启动时给的那个地址打开，如 http://127.0.0.1:8765/";
export const LOCAL = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];
const PLAIN = ["/api/fonts", "/api/archive/view", "/api/grid", "/api/master"];
const ELSEWHERE =
  "用这个地址打不开这份稿子。在开着这个服务的那台电脑上用 127.0.0.1 或 localhost 打开；别的设备用 serve --lan 打印的那个地址打开";
const NEAR_ONLY = { error: "只在这台电脑上、用 127.0.0.1 或 localhost 打开才能看" };
const NAME = new RegExp(`^[${WORD_CHARS}-]+$`, "u");
const PAGE_NAME = new RegExp(String.raw`^[^/\\.<>:"|?*${SPACE}][^/\\<>:"|?*]*$`, "u");
const BOX_KEYS = ["x", "y", "w", "h"];
const KEEP_BUILDS = 50;
const FORMATS = ["html", "pptx", "pdf"] as const;
const quiet = () => {};
const HELP = `usage: serve [-h] [--port PORT] [--lan]

审稿用的本地小服务

options:
  -h, --help   show this help message and exit
  --port PORT
  --lan        让同一个网络里的其他设备也能看`;

function headers(kind: string): HeadersInit {
  return { "Content-Type": kind, "Cache-Control": "no-store" };
}

export function reply(status: number, body: BodyInit, kind: string): Response {
  return new Response(body, { status, headers: headers(kind) });
}

export function json(status: number, body: Body): Response {
  return reply(status, dump(body), "application/json");
}

const bare = (name: string) => name.toLowerCase().replace(/\.$/, "");

export function askedAs(req: Request, lan: boolean): Asked {
  const host = /^(\[[^\]]*\]|[^:]*)(:\d+)?$/.exec(req.headers.get("host") ?? ""),
    name = bare(host?.[1] ?? "");
  if (LOOPBACK.includes(name)) return "loopback";
  const network =
    isIP(name.replace(/^\[|\]$/g, "")) > 0 ||
    /^[^.]+$/.test(name) ||
    name.endsWith(".local") ||
    (name !== "" && name === bare(hostname()));
  return lan && network ? "network" : "elsewhere";
}

export function elsewhere(path: string): Response {
  return path.startsWith("/api/") && !PLAIN.includes(path)
    ? json(403, { error: ELSEWHERE })
    : reply(403, ELSEWHERE, "text/plain; charset=utf-8");
}

function failed(e: unknown): Response {
  if (e instanceof Conflict) return json(409, { error: e.message, current: e.current });
  if (e instanceof ArchiveError || e instanceof BrokenFile || e instanceof ExportRefused)
    return json(409, { error: e.message });
  if (e instanceof BadRequest) return json(400, { error: `请求里的内容不对：${e.message}` });
  if (e instanceof DeckError && !(e instanceof UsageError))
    return json(500, { error: `写进去了，但重拼失败：${e.message}` });
  throw e;
}

export function sha1(data: string | Uint8Array): string {
  return createHash("sha1").update(data).digest("hex").slice(0, 12);
}

export function stamps(paths: string[]): Stamp {
  const out: Stamp = new Map();
  for (const p of paths) {
    try {
      const st = statSync(p, { bigint: true });
      out.set(p, `${st.mtimeNs} ${st.size}`);
    } catch {}
  }
  return out;
}

export function sameStamps(a: Stamp, b: Stamp): boolean {
  return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
}

function sources(root: string): Stamp {
  const folder = join(root, "pages");
  const pages = existsSync(folder)
    ? readdirSync(folder)
        .filter(f => f.endsWith(".html"))
        .map(f => join(folder, f))
    : [];
  const assets = assetsIn(root).files.map(path => join(root, path));
  return stamps([
    join(root, "deck.json"),
    join(root, "tokens.css"),
    join(root, "theme.css"),
    join(root, "master.html"),
    ...pages,
    ...assets,
  ]);
}

function isNumber(v: Json | undefined): v is number | bigint {
  return typeof v === "number" || typeof v === "bigint";
}

function roundToInt(v: number | bigint): bigint {
  return typeof v === "bigint" ? v : BigInt(roundInt(v));
}

function foreign(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return true;
  const origin = req.headers.get("origin");
  return origin !== null && origin !== new URL(req.url).origin;
}

function broken(e: unknown): Response {
  if (e instanceof BrokenFile) return json(409, { error: e.message });
  throw e;
}

async function body(req: Request): Promise<Json> {
  try {
    return parse(await req.text());
  } catch (e) {
    if (e instanceof SyntaxError) throw new BadRequest(e.message);
    throw e;
  }
}

function fields(data: Json): Obj {
  if (!isObj(data)) throw new BadRequest("要的是一个 JSON 对象");
  return data;
}

function need(data: Obj, key: string): Json {
  if (!(key in data)) throw new BadRequest(`缺 ${key}`);
  return data[key]!;
}

function textOrNothing(v: Json | undefined, what: string): void {
  if (truthy(v) && typeof v !== "string") throw new BadRequest(`${what} 要是文字`);
}

function atIn(v: Json | undefined, what: string): void {
  if (!isObj(v)) throw new BadRequest(`${what} 要是一个对象`);
  for (const k of ["text", "before", "after"]) textOrNothing(v[k], `${what}.${k}`);
}

function editsIn(edits: Json): Obj[] {
  if (!Array.isArray(edits)) throw new BadRequest("edits 要是一个列表");
  for (const e of edits) {
    if (!isObj(e)) throw new BadRequest("edits 里每一项要是一个对象");
    if (typeof need(e, "page") !== "string") throw new BadRequest("page 要是文字");
    if (typeof need(e, "lang") !== "string") throw new BadRequest("lang 要是文字");
    const notes = truthy(e.notes);
    const other = truthy(e.box) || truthy(e.image) || "kids" in e || "for" in e || truthy(e.split);
    if (other || !notes) atIn(need(e, "at"), "at");
    if (truthy(e.box) && !isObj(e.box)) throw new BadRequest("box 要是一个对象");
    if (truthy(e.image)) {
      if (!isObj(e.image)) throw new BadRequest("image 要是一个对象");
      textOrNothing(e.image.name, "image.name");
    }
    for (const kid of Array.isArray(e.kids) ? e.kids : []) {
      if (!isObj(kid)) throw new BadRequest("kids 里每一项要是一个对象");
      for (const k of ["like", "at"]) if (isObj(kid[k])) atIn(kid[k], `kids.${k}`);
    }
    if (notes || !other) textOrNothing(e.html, "html");
    if (notes) textOrNothing(e.text, "text");
  }
  return edits as Obj[];
}

function byIn(data: Obj): string {
  return codePoints(truthy(data.by) ? asText(data.by) : "", 0, 40);
}

function shaIn(v: Json): string {
  if (!truthy(v)) return "";
  if (typeof v !== "string") throw new BadRequest("存档编号要是文字");
  return v;
}

function fromIn(src: Json | undefined): From | null {
  if (src === undefined || src === null) return null;
  if (isObj(src) && src.copy !== undefined && src.copy !== null) {
    if (typeof src.copy === "string") return { copy: src.copy };
  } else if (isObj(src) && src.blank === true) return { blank: true };
  throw new BadRequest("页面清单里新页的来源不对");
}

function wantIn(raw: Json): Want {
  if (!isObj(raw) || typeof raw.name !== "string" || !PAGE_NAME.test(raw.name))
    throw new BadRequest("页面清单里的一项不对");
  const who = raw.for;
  if (
    who !== undefined &&
    who !== null &&
    !(Array.isArray(who) && who.length && who.every(a => typeof a === "string" && NAME.test(a)))
  ) {
    throw new BadRequest("页面清单里「给谁看」不对");
  }
  return {
    name: raw.name,
    hidden: truthy(raw.hidden),
    for: (who ?? null) as string[] | null,
    from: fromIn(raw.from),
  };
}

function opsIn(ops: Json): PageOps {
  if (!isObj(ops)) throw new BadRequest("pages 要是一个对象");
  const base = need(ops, "base"),
    was = need(ops, "was"),
    want = need(ops, "want");
  if (!Array.isArray(base) || !base.every(f => typeof f === "string"))
    throw new BadRequest("pages.base 要是文件名的列表");
  if (!Array.isArray(was) || !Array.isArray(want))
    throw new BadRequest("pages.was 和 pages.want 要是列表");
  return { base: base as string[], was: was.map(wantIn), want: want.map(wantIn) };
}

class Line {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(job: () => Promise<T> | T): Promise<T> {
    const run = this.tail.then(job);
    this.tail = run.catch(() => {});
    return run;
  }
}

function topHtml(dir: string): string[] {
  return readdirSync(dir).filter(f => f.endsWith(".html"));
}

async function rendered(root: string, sha: string): Promise<string> {
  const cache = join(tmpdir(), "deck-skeleton-archive");
  const skeleton = strip(textAt(join(root, "skeleton", "VERSION")));
  const out = join(cache, `${archive.onTheLine(root, sha)}-${skeleton}.html`);
  if (existsSync(out) && statSync(out).isFile()) return out;
  const tmp = mkdtempSync(join(tmpdir(), "tmp"));
  try {
    const deck = join(tmp, "deck"),
      index = join(tmp, "index");
    mkdirSync(deck);
    archive.checkout(root, sha, deck, index);
    cpSync(join(root, "skeleton"), join(deck, "skeleton"), { recursive: true });
    let cfg: Config;
    try {
      cfg = readConfig(deck);
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      throw new ArchiveError("那一份用现在的骨架拼不出来：" + e.message);
    }
    for (const font of cfg.fonts) {
      const there = join(deck, font.file),
        here = join(root, font.file);
      if (
        !existsSync(there) &&
        existsSync(here) &&
        statSync(here).isFile() &&
        !linkedOut(root, font.file)
      ) {
        mkdirSync(dirname(there), { recursive: true });
        copyFileSync(here, there);
      }
    }
    const version = cfg.versions.has("internal") ? "internal" : [...cfg.versions.keys()][0]!;
    const before = new Set(topHtml(deck));
    const said: string[] = [];
    let failed = "";
    try {
      await build(deck, ["--version", version], archive.KEPT_AT_BUILD, line => said.push(line));
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      failed = e.message;
    }
    const made = topHtml(deck)
      .filter(f => !before.has(f))
      .sort(byCodePoint);
    if (failed || !made.length) {
      const lines = strip(failed || said.join("\n"))
        .split("\n")
        .filter(Boolean);
      throw new ArchiveError("那一份用现在的骨架拼不出来：" + (lines.at(-1) ?? "没有输出"));
    }
    mkdirSync(cache, { recursive: true });
    renameSync(join(deck, made[0]!), out);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return out;
}

export class Service {
  private readonly state: State = {
    seen: new Map(),
    builds: new Map(),
    pending: [],
    fonts: "",
    error: "",
    n: 0,
  };
  private readonly start = Date.now().toString(16);
  private readonly writes = new Line();
  private readonly builds = new Line();
  private readonly checks = new Line();
  private job: Job | null = null;
  private readonly review: string;
  private readonly index: string;

  constructor(readonly root: string) {
    this.review = join(root, "review");
    this.index = join(root, "index.html");
    const indexNs = statSync(this.index, { bigint: true }).mtimeNs;
    const now = sources(root);
    this.state.builds.set(String(indexNs), null);
    this.state.seen = [...now.values()].every(v => BigInt(v.split(" ")[0]!) <= indexNs)
      ? now
      : new Map();
    const fonts = /<style>\n((?:@font-face\{[^}]*\}\n)*)/.exec(textAt(this.index));
    this.state.fonts = fonts ? fonts[1]! : "";
    archive.stopComparing(root);
  }

  private indexMtime(): string {
    return String(statSync(this.index, { bigint: true }).mtimeNs);
  }

  private reviewRev(): string {
    const f = join(this.review, "comments.json");
    return existsSync(f) ? sha1(readFileSync(f)) : "";
  }

  private rebuild(
    tokens: Token[] | null,
    keptAt = archive.KEPT_AT_PAGE_SAVE,
    say: (line: string) => void = quiet,
  ): Promise<string> {
    return this.builds.run(() => this.rebuildNow(tokens, keptAt, say));
  }

  private async rebuildNow(
    tokens: Token[] | null,
    keptAt = archive.KEPT_AT_PAGE_SAVE,
    say: (line: string) => void = quiet,
  ): Promise<string> {
    const now = sources(this.root);
    const ours = tokens !== null && sameStamps(now, this.state.seen);
    this.state.seen = now;
    let info;
    try {
      info = await build(this.root, [], keptAt, say);
    } catch (e) {
      const said = plainMessage(e);
      if (said === null) console.error(e);
      this.state.error = said ?? `拼装出错了：${e instanceof Error ? e.message : String(e)}`;
      throw new BuildFailed(this.state.error);
    }
    this.state.error = "";
    this.state.fonts = info!.fonts;
    const m = this.indexMtime();
    this.state.builds.set(m, ours ? tokens : null);
    [...this.state.builds.keys()]
      .slice(0, -KEEP_BUILDS)
      .forEach(old => this.state.builds.delete(old));
    return m;
  }

  wrote(paths: string[]): Token {
    for (const [p, v] of stamps(paths)) this.state.seen.set(p, v);
    const token = `${this.start}-${++this.state.n}`;
    this.state.pending.push(token);
    void this.builds.run(async () => {
      await new Promise(resolve => setImmediate(resolve));
      const tokens = this.state.pending;
      this.state.pending = [];
      if (tokens.length) await this.rebuildNow(tokens).catch(quiet);
    });
    return token;
  }

  private archives(): Body {
    const reason = archive.whyUnavailable(this.root);
    if (reason) return { unavailable: reason, timeline: [], comparing: null };
    const held = archive.comparing(this.root);
    return {
      unavailable: "",
      timeline: archive.timeline(this.root),
      comparing: held && {
        id: held.id,
        ts: BigInt(held.ts),
        differs: archive.differsFromNow(this.root, held.id),
      },
    };
  }

  private readonly posts: Record<string, Action> = {
    "/api/save": async data => {
      const edits = editsIn(need(data, "edits")),
        by = byIn(data),
        cfg = readConfig(this.root);
      const ops = truthy(data.pages) ? opsIn(data.pages!) : null;
      let refused = "",
        done: { files: string[] | null; made: ReadonlySet<string>; changed: boolean } = {
          files: null,
          made: new Set(),
          changed: false,
        };
      if (ops)
        await this.builds.run(() => {
          archive.keepIfAvailable(this.root, archive.KEPT_BEFORE_PAGE_OPS);
          try {
            done = edit.savePages(this.root, cfg, ops, by);
          } catch (e) {
            if (!(e instanceof Conflict)) throw e;
            refused = e.message;
          }
          if (done.changed) this.state.seen = sources(this.root);
        });
      const before = new Map<string, [string, string]>();
      for (const e of edits) {
        try {
          const path = edit.pageFile(this.root, e.page as string);
          if (!before.has(e.page as string)) before.set(e.page as string, [path, readText(path)]);
        } catch (x) {
          if (!(x instanceof Conflict)) throw x;
        }
      }
      const out = edit.saveMany(this.root, cfg, edits, by);
      edit.settleNewPages(this.root, cfg, done.made);
      const warn = [...before.values()].flatMap(([path, old]) =>
        edit.newWarnings(basename(path), old, readText(path)),
      );
      warn.push(
        ...out.files
          .filter(f => !f.endsWith(".html"))
          .map(f => `新图存成了 ${relative(this.root, f)}，记得在 assets/来源.md 补上它的来源`),
      );
      const shown = new Set([...before.keys(), ...[...done.made].sort(byCodePoint)]);
      return {
        token: out.files.length || done.changed ? this.wrote(out.files) : null,
        saved: out.saved.map(BigInt),
        failed: out.failed,
        warn,
        pages: new Map([...shown].map(name => [name, workPage(this.root, cfg, name)])),
        files: done.files,
        pagesError: refused,
      };
    },
    "/api/undo": async data => {
      const cfg = readConfig(this.root);
      if (truthy(data.batch)) {
        const [undone, left] = edit.undoBatch(this.root, cfg, data.batch!);
        return {
          undone: BigInt(undone.length),
          left: left.map(c => c.id!),
          mtime: undone.length ? await this.rebuild(null) : null,
        };
      }
      const id = need(data, "id");
      if (edit.isPageRecord(this.root, id))
        return this.builds.run(async () => {
          archive.keepIfAvailable(this.root, archive.KEPT_BEFORE_PAGE_OPS);
          edit.undo(this.root, cfg, id, false);
          return { reload: true, mtime: await this.rebuildNow(null) };
        });
      const [page, left] = edit.undo(this.root, cfg, id, truthy(data.step));
      return this.onePage(cfg, page, true, left);
    },
    "/api/replace": async data => {
      const cfg = readConfig(this.root);
      const dry = !truthy(data.write);
      const find = need(data, "find"),
        to = data.to,
        langs = data.langs;
      textOrNothing(find, "find");
      textOrNothing(to, "to");
      if (truthy(langs) && !Array.isArray(langs)) throw new BadRequest("langs 要是一个列表");
      const out = edit.replaceAll(
        this.root,
        cfg,
        truthy(find) ? (find as string) : "",
        truthy(to) ? (to as string) : "",
        truthy(langs) ? (langs as Json[]) : null,
        byIn(data),
        dry,
      );
      return {
        hits: out.hits,
        skipped: out.skipped,
        batch: out.batch,
        mtime: out.changes.length ? await this.rebuild(null) : null,
      };
    },
    "/api/export": async data => this.startExport(data),
    "/api/export/reveal": async () => {
      const job = this.job;
      if (!job || job.state !== "done") throw new ExportRefused("还没有导出好的文件");
      if (!existsSync(job.file)) throw new ExportRefused(`${basename(job.file)} 不在稿子目录里了`);
      if (
        (await Bun.spawn(["open", "-R", job.file], { stdout: "ignore", stderr: "ignore" })
          .exited) !== 0
      )
        throw new ExportRefused(`访达没打开 ${basename(job.file)}`);
      return { shown: job.file };
    },
    "/api/archive/compare": async data => {
      const id = data.id;
      if (truthy(id)) archive.compareWith(this.root, shaIn(id ?? null));
      else archive.stopComparing(this.root);
      return { mtime: await this.rebuild(null, archive.KEPT_AT_BUILD) };
    },
    "/api/archive/restore": async data => {
      const deleted = truthy(data.deleted);
      const page = deleted ? need(data, "page") : (data.page ?? null);
      if ((deleted || page !== null) && typeof page !== "string")
        throw new BadRequest("页名要是文字");
      const sha = shaIn(need(data, "id"));
      return this.builds.run(async () => {
        const changed = deleted
          ? bringBack(this.root, sha, page as string)
          : archive.restore(this.root, sha, page as string | null);
        archive.stopComparing(this.root);
        return { changed, mtime: await this.rebuildNow(null, archive.KEPT_AFTER_RESTORE) };
      });
    },
  };

  private startExport(data: Obj): Body {
    const cfg = readConfig(this.root);
    const { format, version, lang } = data;
    if (typeof format !== "string" || !(FORMATS as readonly string[]).includes(format))
      throw new BadRequest(`格式要是 ${FORMATS.join("、")} 之一`);
    if (typeof version !== "string" || !cfg.versions.has(version))
      throw new BadRequest(`这份稿子没有叫 ${asText(version ?? null)} 的版本`);
    if (typeof lang !== "string" || !cfg.langs.includes(lang))
      throw new BadRequest(`deck.json 的 langs 里没有 ${asText(lang ?? null)}`);
    const running = this.job?.state === "running" ? this.job : null;
    if (running) throw new ExportRefused(`正在出 ${basename(running.file)}，出完再导出下一份`);
    const view = cfg.versions.get(version)!;
    const html = format === "html";
    this.job = {
      format: format as Format,
      version,
      lang,
      started: Date.now(),
      state: "running",
      error: "",
      file: join(
        this.root,
        html
          ? outputName(this.root, cfg, version)
          : exportName(this.root, cfg, version, lang, "." + format),
      ),
      onlyOurs: view.audience !== "external" || (format !== "pdf" && view.notes !== false),
    };
    void this.runExport(
      this.job,
      html ? ["build", "--version", version] : [format, "--version", version, "--lang", lang],
    );
    return this.exportState();
  }

  private async runExport(job: Job, args: string[]): Promise<void> {
    const proc = Bun.spawn([process.execPath, Bun.main, ...args], {
      cwd: this.root,
      stdout: "inherit",
      stderr: "pipe",
    });
    const said = strip(await new Response(proc.stderr).text()),
      code = await proc.exited;
    if (code === 0 && existsSync(job.file)) job.state = "done";
    else {
      job.state = "failed";
      job.error = said.split("\n").at(-1) || `没出来（退出码 ${code}）`;
    }
  }

  private exportState(): Body {
    const job = this.job;
    if (!job) return { state: "idle" };
    return {
      state: job.state,
      format: job.format,
      version: job.version,
      lang: job.lang,
      seconds: BigInt(Math.floor((Date.now() - job.started) / 1000)),
      file: job.file,
      name: basename(job.file),
      onlyOurs: job.onlyOurs,
      error: job.error,
    };
  }

  private async check(url: URL): Promise<Response> {
    const cfg = readConfig(this.root);
    const view = cfg.versions.get(url.searchParams.get("version") ?? ""),
      lang = url.searchParams.get("lang") ?? "";
    if (!view || !cfg.langs.includes(lang)) return json(400, { error: "没有这个版本或这种语言" });
    try {
      const found = await this.checks.run(() => inspect(this.root, cfg, [lang], [view.audience]));
      return json(200, {
        found: found.map(f => ({ kind: f.kind, n: BigInt(f.n), page: f.page, text: f.text })),
      });
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      return json(500, { error: e.message });
    }
  }

  private onePage(cfg: Config, page: string, changed: boolean, change: Obj | null): Body {
    return {
      token: changed ? this.wrote([edit.pageFile(this.root, page)]) : null,
      change,
      name: page,
      page: workPage(this.root, cfg, page),
    };
  }

  private readonly gets: Record<
    string,
    (url: URL, local: boolean) => Promise<Response> | Response
  > = {
    "/": () => reply(200, readFileSync(this.index), "text/html; charset=utf-8"),
    "/index.html": () => reply(200, readFileSync(this.index), "text/html; charset=utf-8"),
    "/api/review": () => {
      try {
        const state = edit.reviewFile(this.root, "comments.json") as Obj;
        return json(200, {
          state,
          rev: this.reviewRev(),
          done: edit.reviewFile(this.root, "done.json"),
          replies: edit.reviewFile(this.root, "replies.json"),
          where: edit.resolveMarks(this.root, readConfig(this.root), state),
        });
      } catch (e) {
        return broken(e);
      }
    },
    "/api/mtime": () => {
      const m = this.indexMtime();
      if (!this.state.builds.has(m)) {
        this.state.builds.set(m, null);
        this.state.seen = sources(this.root);
      }
      return json(200, {
        mtime: m,
        tokens: this.state.builds.get(m)!,
        error: this.state.error,
        fonts: sha1(this.state.fonts),
        review: this.reviewRev(),
      });
    },
    "/api/export": (_, local) =>
      local
        ? json(200, this.exportState())
        : json(403, { error: "只能在开着这个服务的那台电脑上导出" }),
    "/api/check": (url, local) =>
      local ? this.check(url) : json(403, { error: "只能在开着这个服务的那台电脑上导出" }),
    "/api/fonts": () => reply(200, this.state.fonts, "text/css; charset=utf-8"),
    "/api/archives": async (_, local) =>
      local ? json(200, await this.writes.run(() => this.archives())) : json(403, NEAR_ONLY),
    "/api/archive/view": async (url, local) => {
      if (!local) return reply(403, NEAR_ONLY.error, "text/plain; charset=utf-8");
      try {
        const file = await this.writes.run(() =>
          rendered(this.root, url.searchParams.get("id") ?? ""),
        );
        return reply(200, readFileSync(file), "text/html; charset=utf-8");
      } catch (e) {
        if (!(e instanceof ArchiveError)) throw e;
        return reply(409, e.message, "text/plain; charset=utf-8");
      }
    },
    "/api/changes": (_, local) =>
      this.writes
        .run(() => edit.listing(this.root, readConfig(this.root)))
        .then(found => json(200, { ...found, local }), broken),
    "/api/page": url => {
      const cfg = readConfig(this.root);
      let page;
      try {
        page = workPage(this.root, cfg, url.searchParams.get("name") ?? "");
      } catch (e) {
        if (!(e instanceof DeckError)) throw e;
        return json(500, { error: e.message });
      }
      return page ? json(200, page) : json(404, { error: "稿子里没有这一页" });
    },
    "/api/pages": async () =>
      json(
        200,
        await this.writes.run(() => ({
          taken: [...namesTaken(this.root, edit.records(this.root))].sort(byCodePoint),
          noArchive: archive.whyUnavailable(this.root),
        })),
      ),
    "/api/archive/pages": async (url, local) => {
      if (!local) return json(403, NEAR_ONLY);
      try {
        return json(200, {
          pages: await this.writes.run(() =>
            deletedIn(this.root, url.searchParams.get("id") ?? "", edit.records(this.root)),
          ),
        });
      } catch (e) {
        if (!(e instanceof ArchiveError)) throw e;
        return json(409, { error: e.message });
      }
    },
  };

  private async post(req: Request, path: string, local: boolean): Promise<Response> {
    const action = Object.hasOwn(this.posts, path) ? this.posts[path] : undefined;
    if (!action) return reply(404, "not found", "text/plain");
    if (!local) return json(403, { error: "只能在开着这个服务的那台电脑上改。这里能看、能提意见" });
    if (strip((req.headers.get("Content-Type") ?? "").split(";")[0]!) !== "application/json")
      return json(415, { error: "请求的格式不对" });
    try {
      const data = fields(await body(req));
      return json(200, await this.writes.run(() => action(data)));
    } catch (e) {
      return failed(e);
    }
  }

  private async put(req: Request, path: string, local: boolean): Promise<Response> {
    if (!["/api/review", "/api/grid", "/api/master"].includes(path))
      return reply(404, "not found", "text/plain");
    if (path !== "/api/review" && !local)
      return reply(
        403,
        "出血线和母版位置只能在开着这个服务的那台电脑上改",
        "text/plain; charset=utf-8",
      );
    let data: Obj;
    try {
      data = fields(await body(req));
    } catch (e) {
      if (!(e instanceof BadRequest)) throw e;
      return reply(400, `请求里的内容不对：${e.message}`, "text/plain; charset=utf-8");
    }
    if (path === "/api/grid") return this.putGrid(data.name, data.value);
    if (path === "/api/master") return this.putMaster(data.name, data.box);
    return this.writes
      .run(() => this.putReview(data))
      .catch(e => {
        if (e instanceof Conflict) throw e;
        return failed(e);
      });
  }

  private putReview(data: Obj): Response {
    if ("rev" in data && data.rev !== this.reviewRev())
      return json(409, { error: "批注在别的标签里改过了" });
    const state = need(data, "state"),
      md = need(data, "md");
    if (typeof md !== "string") throw new BadRequest("md 要是文字");
    keepIn(this.root, ["review/comments.json", "review/comments.v1.json", "review/review.md"]);
    mkdirSync(this.review, { recursive: true });
    this.keepOldComments(state);
    writeFileSync(join(this.review, "comments.json"), dump(state, { indent: 2 }) + "\n");
    writeFileSync(join(this.review, "review.md"), md);
    return json(200, { rev: this.reviewRev() });
  }

  private keepOldComments(next: Json): void {
    const now = join(this.review, "comments.json"),
      kept = join(this.review, "comments.v1.json");
    const isV2 = (v: Json) => isObj(v) && isNumber(v.v) && Number(v.v) === 2;
    if (existsSync(kept) || !existsSync(now) || !isV2(next)) return;
    let old: Json = null;
    try {
      old = parse(textAt(now));
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
    if (!isObj(old) || (truthy(old) && !isV2(old))) writeFileSync(kept, readFileSync(now));
  }

  private putGrid(name: Json | undefined, value: Json | undefined): Promise<Response> | Response {
    if (
      typeof name !== "string" ||
      !GRID_KEYS.includes(name) ||
      !(value === null || value === undefined || isNumber(value))
    ) {
      return reply(400, "不认识的出血线", "text/plain; charset=utf-8");
    }
    return this.putSetting(
      "grid",
      name,
      value === null || value === undefined ? null : roundToInt(value),
    );
  }

  private putMaster(name: Json | undefined, box: Json | undefined): Promise<Response> | Response {
    const keys = isObj(box) ? Object.keys(box) : [];
    const boxOk =
      box === null ||
      box === undefined ||
      (isObj(box) &&
        ["x", "y", "w"].every(k => keys.includes(k)) &&
        keys.every(k => BOX_KEYS.includes(k)) &&
        Object.values(box).every(isNumber));
    if (typeof name !== "string" || !NAME.test(name) || !boxOk)
      return reply(400, "母版元素的名字或位置不对", "text/plain; charset=utf-8");
    const rounded = isObj(box)
      ? Object.fromEntries(
          Object.entries(box).map(([k, v]) => [k, roundToInt(v as number | bigint)]),
        )
      : null;
    return this.putSetting("master", name, rounded);
  }

  private putSetting(key: string, name: string, value: Json): Promise<Response> {
    return this.writes.run(async () => {
      const file = join(this.root, "deck.json");
      keepIn(this.root, ["deck.json"]);
      const cfg = readRaw(this.root);
      const group: Obj = isObj(cfg[key]) && truthy(cfg[key]) ? cfg[key] : {};
      if (value === null) delete group[name];
      else group[name] = value;
      cfg[key] = group;
      if (!truthy(group)) delete cfg[key];
      writeFileSync(file, dump(cfg, { indent: 2 }) + "\n");
      try {
        return reply(
          200,
          await this.rebuild(null, archive.KEPT_AT_PAGE_SAVE, line => console.log(line)),
          "text/plain",
        );
      } catch (e) {
        if (!(e instanceof BuildFailed)) throw e;
        return reply(500, `位置存了，但重拼失败：${e.message}`, "text/plain; charset=utf-8");
      }
    });
  }

  handle(req: Request, ip: string, lan = false): Promise<Response> | Response {
    if (!URL.canParse(req.url)) return json(400, { error: WRONG_ADDRESS });
    const url = new URL(req.url),
      asked = askedAs(req, lan);
    if (asked === "elsewhere") return elsewhere(url.pathname);
    const local = LOCAL.has(ip) && asked === "loopback";
    if (req.method === "GET") {
      const route = Object.hasOwn(this.gets, url.pathname) ? this.gets[url.pathname] : undefined;
      return route ? route(url, local) : reply(404, "not found", "text/plain");
    }
    if (foreign(req)) return json(403, { error: "别的网站不能改这份稿子，只有这个审稿页能改" });
    if (req.method === "POST") return this.post(req, url.pathname, local);
    if (req.method === "PUT") return this.put(req, url.pathname, local);
    return reply(501, `Unsupported method (${JSON.stringify(req.method)})`, "text/plain");
  }
}

export async function lanIp(): Promise<string> {
  const s = await Bun.udpSocket({ connect: { hostname: "10.255.255.255", port: 1 } });
  try {
    return s.address.address;
  } finally {
    s.close();
  }
}

export async function serve(root: string, argv: string[]): Promise<void> {
  const a = parseArgs(
    HELP,
    [
      { long: "--port", takes: true, int: true },
      { long: "--lan", takes: false },
    ],
    argv,
  );
  if (a === null) {
    console.log(HELP);
    return;
  }
  const port = Number(a.get("--port") ?? 8765),
    lan = a.has("--lan");
  if (!existsSync(join(root, "index.html")))
    throw new DeckError("还没有 index.html，先跑 bun skeleton/cli.js build");
  const service = new Service(root);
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
  console.log("意见存在 review/ 里；页面上改的字直接写进 pages/。按 Ctrl+C 停。");
  process.on("SIGINT", () => process.exit(0));
}
