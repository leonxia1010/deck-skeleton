import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as archive from "./archive.ts";
import { ArchiveError } from "./archive.ts";
import { GRID_KEYS, main as build } from "./build.ts";
import { strip, WORD_CHARS } from "./chars.ts";
import { DeckError, UsageError } from "./error.ts";
import { dump, isObj, parse, truthy, type Json, type Obj } from "./json.ts";

type Stamp = Map<string, string>;
type Token = string;
type State = { seen: Stamp; builds: Map<string, Token[] | null>; pending: Token[]; fonts: string; error: string; n: number };
type Body = Parameters<typeof dump>[0];
type Action = (data: Obj) => Promise<Body>;

class BadRequest extends DeckError {}
class BuildFailed extends DeckError {}
class NotMoved extends DeckError {}

const LOCAL = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const MASTER_NAME = new RegExp(`^[${WORD_CHARS}-]+$`, "u");
const BOX_KEYS = ["x", "y", "w", "h"];
const KEEP_BUILDS = 50;
const quiet = () => {};
const HELP = `usage: serve [-h] [--port PORT] [--lan]

审稿用的本地小服务

options:
  -h, --help   show this help message and exit
  --port PORT
  --lan        让同一个网络里的其他设备也能看`;

const notMoved = (block: string) => `这个接口还没搬到新程序，第 ${block} 块搬`;
const later = (block: string): Action => () => Promise.reject(new NotMoved(notMoved(block)));

function headers(kind: string): HeadersInit {
  return { "Content-Type": kind, "Cache-Control": "no-store" };
}

function reply(status: number, body: BodyInit, kind: string): Response {
  return new Response(body, { status, headers: headers(kind) });
}

function json(status: number, body: Body): Response {
  return reply(status, dump(body), "application/json");
}

function failed(e: unknown): Response {
  if (e instanceof NotMoved) return json(501, { error: e.message });
  if (e instanceof ArchiveError) return json(409, { error: e.message });
  if (e instanceof BuildFailed) return json(500, { error: `写进去了，但重拼失败：${e.message}` });
  if (e instanceof BadRequest) return json(400, { error: `请求里的内容不对：${e.message}` });
  throw e;
}

function sha1(data: string | Uint8Array): string {
  return createHash("sha1").update(data).digest("hex").slice(0, 12);
}

function stamps(paths: string[]): Stamp {
  const out: Stamp = new Map();
  for (const p of paths) {
    try {
      const st = statSync(p, { bigint: true });
      out.set(p, `${st.mtimeNs} ${st.size}`);
    } catch {}
  }
  return out;
}

function sameStamps(a: Stamp, b: Stamp): boolean {
  return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
}

function sources(root: string): Stamp {
  const inside = (dir: string, keep: (rel: string) => boolean, recursive: boolean) =>
    existsSync(dir) ? readdirSync(dir, { recursive }).map(String).filter(keep).map(rel => join(dir, rel)) : [];
  const pages = inside(join(root, "pages"), f => f.endsWith(".html"), false);
  const assets = inside(join(root, "assets"), () => true, true).filter(p => statSync(p).isFile());
  return stamps([join(root, "deck.json"), join(root, "theme.css"), join(root, "master.html"), ...pages, ...assets]);
}

function isNumber(v: Json | undefined): v is number | bigint {
  return typeof v === "number" || typeof v === "bigint";
}

function pyRound(v: number | bigint): bigint {
  if (typeof v === "bigint") return v;
  const floor = Math.floor(v), rest = v - floor;
  return BigInt(rest > 0.5 || (rest === 0.5 && floor % 2 !== 0) ? floor + 1 : floor);
}

function readJson(path: string, empty: Json): Json {
  return existsSync(path) ? parse(readFileSync(path, "utf8")) : empty;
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

function shaIn(v: Json): string {
  if (!truthy(v)) return "";
  if (typeof v !== "string") throw new BadRequest("存档编号要是文字");
  return v;
}

export class Service {
  private readonly state: State = { seen: new Map(), builds: new Map(), pending: [], fonts: "", error: "", n: 0 };
  private readonly start = Date.now().toString(16);
  private tail: Promise<unknown> = Promise.resolve();
  private readonly review: string;
  private readonly index: string;

  constructor(readonly root: string) {
    this.review = join(root, "review");
    this.index = join(root, "index.html");
    const indexNs = statSync(this.index, { bigint: true }).mtimeNs;
    const now = sources(root);
    this.state.builds.set(String(indexNs), null);
    this.state.seen = [...now.values()].every(v => BigInt(v.split(" ")[0]!) <= indexNs) ? now : new Map();
    const fonts = /<style>\n((?:@font-face\{[^}]*\}\n)*)/.exec(readFileSync(this.index, "utf8"));
    this.state.fonts = fonts ? fonts[1]! : "";
    archive.stopComparing(root);
  }

  private queued<T>(job: () => Promise<T> | T): Promise<T> {
    const run = this.tail.then(job);
    this.tail = run.catch(() => {});
    return run;
  }

  private indexMtime(): string {
    return String(statSync(this.index, { bigint: true }).mtimeNs);
  }

  private reviewRev(): string {
    const f = join(this.review, "comments.json");
    return existsSync(f) ? sha1(readFileSync(f)) : "";
  }

  private async rebuild(tokens: Token[] | null, keptAt = archive.KEPT_AT_PAGE_SAVE, say: (line: string) => void = quiet): Promise<string> {
    const now = sources(this.root);
    const ours = tokens !== null && sameStamps(now, this.state.seen);
    this.state.seen = now;
    let info;
    try {
      info = await build(this.root, [], keptAt, say);
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      this.state.error = e.message;
      throw new BuildFailed(e.message);
    }
    this.state.error = "";
    this.state.fonts = info!.fonts;
    const m = this.indexMtime();
    this.state.builds.set(m, ours ? tokens : null);
    [...this.state.builds.keys()].slice(0, -KEEP_BUILDS).forEach(old => this.state.builds.delete(old));
    return m;
  }

  wrote(paths: string[]): Token {
    for (const [p, v] of stamps(paths)) this.state.seen.set(p, v);
    const token = `${this.start}-${++this.state.n}`;
    this.state.pending.push(token);
    void this.queued(async () => {
      await new Promise(resolve => setImmediate(resolve));
      const tokens = this.state.pending;
      this.state.pending = [];
      if (tokens.length) await this.rebuild(tokens).catch(e => { if (!(e instanceof BuildFailed)) console.error(e); });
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
      comparing: held && { id: held.id, ts: BigInt(held.ts), differs: archive.differsFromNow(this.root, held.id) },
    };
  }

  private readonly posts: Record<string, Action> = {
    "/api/save": later("7、8"),
    "/api/undo": later("7、8"),
    "/api/replace": later("7"),
    "/api/archive/compare": async data => {
      const id = data.id;
      if (truthy(id)) archive.compareWith(this.root, shaIn(id ?? null));
      else archive.stopComparing(this.root);
      return { mtime: await this.rebuild(null, archive.KEPT_AT_BUILD) };
    },
    "/api/archive/restore": async data => {
      if (truthy(data.deleted)) return later("8")(data);
      const page = data.page ?? null;
      if (page !== null && typeof page !== "string") throw new BadRequest("页名要是文字");
      const changed = archive.restore(this.root, shaIn(need(data, "id")), page);
      archive.stopComparing(this.root);
      return { changed, mtime: await this.rebuild(null, archive.KEPT_AFTER_RESTORE) };
    },
  };

  private readonly gets: Record<string, (url: URL, local: boolean) => Promise<Response> | Response> = {
    "/": () => reply(200, readFileSync(this.index), "text/html; charset=utf-8"),
    "/index.html": () => reply(200, readFileSync(this.index), "text/html; charset=utf-8"),
    "/api/review": () => {
      const state = readJson(join(this.review, "comments.json"), {});
      return json(200, {
        state, rev: this.reviewRev(), done: readJson(join(this.review, "done.json"), []), replies: readJson(join(this.review, "replies.json"), {}),
      });
    },
    "/api/mtime": () => {
      const m = this.indexMtime();
      if (!this.state.builds.has(m)) {
        this.state.builds.set(m, null);
        this.state.seen = sources(this.root);
      }
      return json(200, { mtime: m, tokens: this.state.builds.get(m)!, error: this.state.error, fonts: sha1(this.state.fonts), review: this.reviewRev() });
    },
    "/api/fonts": () => reply(200, this.state.fonts, "text/css; charset=utf-8"),
    "/api/archives": async () => json(200, await this.queued(() => this.archives())),
    "/api/archive/view": async (url, local) => {
      if (!local) return reply(403, "只在这台电脑上能看", "text/plain; charset=utf-8");
      try {
        const file = await this.queued(() => archive.rendered(this.root, url.searchParams.get("id") ?? ""));
        return reply(200, readFileSync(file), "text/html; charset=utf-8");
      } catch (e) {
        if (!(e instanceof ArchiveError)) throw e;
        return reply(409, e.message, "text/plain; charset=utf-8");
      }
    },
    "/api/changes": () => json(501, { error: notMoved("7") }),
    "/api/page": () => json(501, { error: notMoved("7") }),
    "/api/pages": () => json(501, { error: notMoved("8") }),
    "/api/archive/pages": () => json(501, { error: notMoved("8") }),
  };

  private async post(req: Request, path: string, local: boolean): Promise<Response> {
    const action = Object.hasOwn(this.posts, path) ? this.posts[path] : undefined;
    if (!action) return reply(404, "not found", "text/plain");
    if (!local) return json(403, { error: "只能在开着这个服务的那台电脑上改。这里能看、能提意见" });
    if (strip((req.headers.get("Content-Type") ?? "").split(";")[0]!) !== "application/json") return json(415, { error: "请求的格式不对" });
    try {
      const data = fields(await body(req));
      return json(200, await this.queued(() => action(data)));
    } catch (e) {
      return failed(e);
    }
  }

  private async put(req: Request, path: string): Promise<Response> {
    if (!["/api/review", "/api/grid", "/api/master"].includes(path)) return reply(404, "not found", "text/plain");
    let data: Obj;
    try {
      data = fields(await body(req));
    } catch (e) {
      if (!(e instanceof BadRequest)) throw e;
      return reply(400, `请求里的内容不对：${e.message}`, "text/plain; charset=utf-8");
    }
    if (path === "/api/grid") return this.putGrid(data.name, data.value);
    if (path === "/api/master") return this.putMaster(data.name, data.box);
    return this.queued(() => this.putReview(data)).catch(failed);
  }

  private putReview(data: Obj): Response {
    if ("rev" in data && data.rev !== this.reviewRev()) return json(409, { error: "批注在别的标签里改过了" });
    const state = need(data, "state"), md = need(data, "md");
    if (typeof md !== "string") throw new BadRequest("md 要是文字");
    mkdirSync(this.review, { recursive: true });
    this.keepOldComments(state);
    writeFileSync(join(this.review, "comments.json"), dump(state, { indent: 2 }) + "\n");
    writeFileSync(join(this.review, "review.md"), md);
    return json(200, { rev: this.reviewRev() });
  }

  private keepOldComments(next: Json): void {
    const now = join(this.review, "comments.json"), kept = join(this.review, "comments.v1.json");
    const isV2 = (v: Json) => isObj(v) && isNumber(v.v) && Number(v.v) === 2;
    if (existsSync(kept) || !existsSync(now) || !isV2(next)) return;
    let old: Json = null;
    try {
      old = parse(readFileSync(now, "utf8"));
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
    if (!isObj(old) || (truthy(old) && !isV2(old))) writeFileSync(kept, readFileSync(now));
  }

  private putGrid(name: Json | undefined, value: Json | undefined): Promise<Response> | Response {
    if (typeof name !== "string" || !GRID_KEYS.includes(name) || !(value === null || value === undefined || isNumber(value))) {
      return reply(400, "不认识的出血线", "text/plain; charset=utf-8");
    }
    return this.putSetting("grid", name, value === null || value === undefined ? null : pyRound(value));
  }

  private putMaster(name: Json | undefined, box: Json | undefined): Promise<Response> | Response {
    const keys = isObj(box) ? Object.keys(box) : [];
    const boxOk = box === null || box === undefined
      || (isObj(box) && ["x", "y", "w"].every(k => keys.includes(k)) && keys.every(k => BOX_KEYS.includes(k)) && Object.values(box).every(isNumber));
    if (typeof name !== "string" || !MASTER_NAME.test(name) || !boxOk) return reply(400, "母版元素的名字或位置不对", "text/plain; charset=utf-8");
    const rounded = isObj(box) ? Object.fromEntries(Object.entries(box).map(([k, v]) => [k, pyRound(v as number | bigint)])) : null;
    return this.putSetting("master", name, rounded);
  }

  private putSetting(key: string, name: string, value: Json): Promise<Response> {
    return this.queued(async () => {
      const file = join(this.root, "deck.json");
      const cfg = parse(readFileSync(file, "utf8")) as Obj;
      const group: Obj = isObj(cfg[key]) && truthy(cfg[key]) ? cfg[key] : {};
      if (value === null) delete group[name];
      else group[name] = value;
      cfg[key] = group;
      if (!truthy(group)) delete cfg[key];
      writeFileSync(file, dump(cfg, { indent: 2 }) + "\n");
      try {
        return reply(200, await this.rebuild(null, archive.KEPT_AT_PAGE_SAVE, line => console.log(line)), "text/plain");
      } catch (e) {
        if (!(e instanceof BuildFailed)) throw e;
        return reply(500, `位置存了，但重拼失败：${e.message}`, "text/plain; charset=utf-8");
      }
    });
  }

  handle(req: Request, ip: string): Promise<Response> | Response {
    const url = new URL(req.url);
    const local = LOCAL.has(ip);
    if (req.method === "GET") {
      const route = Object.hasOwn(this.gets, url.pathname) ? this.gets[url.pathname] : undefined;
      return route ? route(url, local) : reply(404, "not found", "text/plain");
    }
    if (req.method === "POST") return this.post(req, url.pathname, local);
    if (req.method === "PUT") return this.put(req, url.pathname);
    return reply(501, `Unsupported method (${JSON.stringify(req.method)})`, "text/plain");
  }
}

function parseArgs(argv: string[]): { port: number; lan: boolean } | null {
  const usage = (msg: string) => new UsageError(`${HELP.split("\n")[0]}\nserve: error: ${msg}`);
  const out = { port: 8765, lan: false };
  for (let k = 0; k < argv.length; k++) {
    const arg = argv[k]!;
    if (arg === "-h" || arg === "--help") return null;
    const [flag, inline] = arg.includes("=") ? [arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)] : [arg, null];
    if (flag === "--lan" && inline === null) out.lan = true;
    else if (flag === "--port") {
      const value = inline ?? argv[++k];
      if (value === undefined || (inline === null && value.startsWith("-") && !/^-\d+$/.test(value))) throw usage("argument --port: expected one argument");
      if (!/^\s*[+-]?\d+\s*$/.test(value)) throw usage(`argument --port: invalid int value: '${value}'`);
      out.port = Number(value);
    } else throw usage(`unrecognized arguments: ${argv.slice(k).join(" ")}`);
  }
  return out;
}

async function lanIp(): Promise<string> {
  const s = await Bun.udpSocket({ connect: { hostname: "10.255.255.255", port: 1 } });
  try {
    return s.address.address;
  } finally {
    s.close();
  }
}

export async function serve(root: string, argv: string[]): Promise<void> {
  const a = parseArgs(argv);
  if (a === null) {
    console.log(HELP);
    return;
  }
  if (!existsSync(join(root, "index.html"))) throw new DeckError("还没有 index.html，先跑 bun skeleton/cli.js build");
  const service = new Service(root);
  try {
    Bun.serve({
      hostname: a.lan ? "0.0.0.0" : "127.0.0.1",
      port: a.port,
      idleTimeout: 0,
      development: false,
      fetch: (req, server) => service.handle(req, server.requestIP(req)?.address ?? ""),
      error: e => {
        console.error(e);
        return reply(500, "出错了", "text/plain; charset=utf-8");
      },
    });
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "EADDRINUSE") throw new DeckError(`端口 ${a.port} 已经有程序在用，换一个：--port 9000`);
    throw e;
  }
  console.log(`审稿地址：http://127.0.0.1:${a.port}/`);
  if (a.lan) console.log(`同一个网络里的其他设备：http://${await lanIp()}:${a.port}/`);
  console.log("意见存在 review/ 里；页面上改的字直接写进 pages/。按 Ctrl+C 停。");
  process.on("SIGINT", () => process.exit(0));
}
