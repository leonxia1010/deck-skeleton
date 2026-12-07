import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { isElement, isNotes, textOf, tree, walk, type Element } from "../src/deck/html.ts";
import { norm, type At } from "../src/deck/text.ts";

export const REPO = join(import.meta.dir, "..");
export const ZH = "zh-Hans";
export const EN = "en";
export type { At };

const IMPLS = ["python", "bun"] as const;
export type Impl = (typeof IMPLS)[number];
export const IMPL: Impl = pickImpl(process.env.DECK_IMPL ?? "python");

function pickImpl(raw: string): Impl {
  const found = IMPLS.find(i => i === raw);
  if (!found) throw new Error(`DECK_IMPL 只认 python 或 bun，现在是「${raw}」`);
  return found;
}

export type Command = "build" | "check" | "pptx";
export type Done = { code: number; out: string; err: string };
export type Reply = { status: number; body: any };
export type Find = { text?: string; tag?: string; nth?: number };
export type How = { kind?: string; host?: string };
export type DeckOptions = { title?: string; langs?: string; name?: string };

const CLI = join(REPO, "src", "cli.ts");
const PYTHON_SCRIPT: Record<Command, string> = { build: "build", check: "check", pptx: "topptx" };
const COMMAND_TIMEOUT = 110_000;
const SOURCES = ["pages", "assets", "master.html", "theme.css", "deck.json"];
const BUSY_PORTS = new Set([8765, 8805, 8820, 8821]);

export const makingFor = (impl: Impl, verb: "new" | "upgrade", args: string[]) =>
  impl === "python"
    ? ["python3", "-I", join(REPO, "skill", "scripts", "new_deck.py"), ...(verb === "upgrade" ? ["--upgrade"] : []), ...args]
    : [process.execPath, CLI, verb, ...args];

const making = (verb: "new" | "upgrade", args: string[]) => makingFor(IMPL, verb, args);

export const commandFor = (impl: Impl, name: Command, args: string[]) =>
  impl === "python" ? ["python3", "-I", `skeleton/${PYTHON_SCRIPT[name]}.py`, ...args] : [process.execPath, CLI, name, ...args];

export const servingFor = (impl: Impl, port: number, lan: boolean) => {
  const flags = ["--port", String(port), ...(lan ? ["--lan"] : [])];
  return impl === "python" ? ["python3", "-I", "skeleton/serve.py", ...flags] : [process.execPath, CLI, "serve", ...flags];
};

export function spawn(cmd: string[], cwd: string, env: Record<string, string | undefined> = process.env): Done {
  const r = Bun.spawnSync(cmd, { cwd, env, stdout: "pipe", stderr: "pipe", timeout: COMMAND_TIMEOUT, killSignal: "SIGKILL" });
  if (r.exitedDueToTimeout) throw new Error(`DECK_IMPL=${IMPL}：${cmd.join(" ")} 跑了 ${COMMAND_TIMEOUT / 1000} 秒还没完，杀掉了`);
  return { code: r.exitCode ?? -1, out: r.stdout.toString(), err: r.stderr.toString() };
}

const live = new Set<Bun.Subprocess>();
const pristine = new Map<string, string>();
const temps = new Set<string>();
let scratch: string | undefined;

export function cleanUp(): void {
  live.forEach(p => p.kill("SIGKILL"));
  live.clear();
  pristine.clear();
  scratch = undefined;
  temps.forEach(removeTemp);
}

export function tempDir(prefix = "dk-"): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  temps.add(dir);
  return dir;
}

function removeTemp(dir: string): void {
  const ps = Bun.spawnSync(["ps", "-axww", "-o", "pid=,command="]).stdout.toString();
  for (const [, pid, file] of ps.matchAll(/^\s*(\d+)\s+\S*officecli __resident-serve__ (.*)$/gm)) {
    if (!file!.startsWith(`${dir}/`)) continue;
    try {
      process.kill(Number(pid), "SIGKILL");
    } catch {}
  }
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  temps.delete(dir);
}

function pristineDeck(title: string, langs: string, name: string): string {
  const key = JSON.stringify([title, langs, name]);
  const known = pristine.get(key);
  if (known) return known;
  scratch ??= tempDir("dk-cache-");
  const dir = join(mkdtempSync(join(scratch, "d-")), name);
  const done = spawn(making("new", [dir, "--title", title, "--langs", langs]), scratch, { ...process.env, TMPDIR: scratch });
  if (done.code !== 0) throw new Error(`DECK_IMPL=${IMPL}：新建稿子失败，退出码 ${done.code}\n${done.err || done.out}`);
  pristine.set(key, dir);
  return dir;
}

export function newDeck(options: DeckOptions = {}): Deck {
  const { title = "测试", langs = `${ZH},${EN}`, name = "稿子" } = options;
  const source = pristineDeck(title, langs, name);
  const tmp = tempDir();
  const copied = spawn(["cp", "-Rp", source, join(tmp, name)], tmp);
  if (copied.code !== 0) throw new Error(`复制稿子失败：${copied.err}`);
  mkdirSync(join(tmp, "t"));
  return new Deck(join(tmp, name), tmp);
}

export function upgrade(dir: string, impl: Impl = IMPL, env: Record<string, string | undefined> = process.env): Done {
  return spawn(makingFor(impl, "upgrade", [dir]), dirname(dir), env);
}

export class Deck {
  private readonly servers: Server[] = [];

  constructor(readonly dir: string, readonly tmp: string, readonly impl: Impl = IMPL) {}

  get env(): Record<string, string | undefined> {
    return { ...process.env, TMPDIR: join(this.tmp, "t") };
  }

  path(rel: string): string {
    return join(this.dir, rel);
  }

  read(rel: string): string {
    return readFileSync(this.path(rel), "utf8");
  }

  bytes(rel: string): Buffer {
    return readFileSync(this.path(rel));
  }

  write(rel: string, content: string | Uint8Array): void {
    mkdirSync(dirname(this.path(rel)), { recursive: true });
    writeFileSync(this.path(rel), content);
  }

  has(rel: string): boolean {
    return existsSync(this.path(rel));
  }

  remove(rel: string): void {
    rmSync(this.path(rel), { recursive: true });
  }

  rename(from: string, to: string): void {
    renameSync(this.path(from), this.path(to));
  }

  json(rel: string): any {
    return JSON.parse(this.read(rel));
  }

  config(): Record<string, any> {
    return this.json("deck.json");
  }

  setConfig(more: Record<string, unknown>): void {
    this.write("deck.json", JSON.stringify({ ...this.config(), ...more }, null, 2) + "\n");
  }

  pageFile(name: string): string {
    const files = readdirSync(this.path("pages")).filter(f => f.endsWith(".html") && f.replace(/^\d+[-_]/, "").slice(0, -5) === name);
    if (files.length === 0) throw new Error(`pages/ 里没有叫 ${name} 的页`);
    return `pages/${files.sort()[0]}`;
  }

  page(name: string): string {
    return this.read(this.pageFile(name));
  }

  swap(page: string, old: string, now: string, count = 1): void {
    const file = this.pageFile(page);
    let text = this.read(file);
    for (let k = 0; k < count; k++) {
      if (!text.includes(old)) throw new Error(`${file} 里少于 ${count} 处「${old}」`);
      text = text.replace(old, () => now);
    }
    this.write(file, text);
  }

  run(name: Command, ...args: string[]): Done {
    return spawn(commandFor(this.impl, name, args), this.dir, this.env);
  }

  runOk(name: Command, ...args: string[]): string {
    const done = this.run(name, ...args);
    if (done.code !== 0) throw new Error(`DECK_IMPL=${this.impl}：${name} ${args.join(" ")} 退出码 ${done.code}\n${done.err || done.out}`);
    return done.out;
  }

  git(...args: string[]): string {
    const done = spawn(["git", ...args], this.dir);
    if (done.code !== 0) throw new Error(`git ${args.join(" ")} 失败：${done.err}`);
    return done.out;
  }

  sources(): Record<string, Buffer> {
    const out: Record<string, Buffer> = {};
    const add = (path: string) => {
      if (!existsSync(path)) return;
      if (statSync(path).isDirectory()) readdirSync(path).sort().forEach(f => add(join(path, f)));
      else out[relative(this.dir, path)] = readFileSync(path);
    };
    SOURCES.forEach(top => add(this.path(top)));
    return out;
  }

  async serve(options: { lan?: boolean } = {}): Promise<Server> {
    const server = await Server.start(this, options.lan ?? false);
    this.servers.push(server);
    return server;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await Promise.all(this.servers.map(s => s.stop()));
    removeTemp(this.tmp);
  }
}

async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const probe = createServer();
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as { port: number };
        probe.close(() => resolve(port));
      });
    });
    if (!BUSY_PORTS.has(port)) return port;
  }
}

export class Server {
  private constructor(readonly port: number, private readonly proc: Bun.Subprocess, private readonly logFile: string) {}

  static async start(deck: Deck, lan: boolean): Promise<Server> {
    const port = await freePort();
    const logFile = join(deck.tmp, `serve-${port}.log`);
    const fd = openSync(logFile, "a");
    const proc = Bun.spawn(servingFor(deck.impl, port, lan), { cwd: deck.dir, env: deck.env, stdout: fd, stderr: fd });
    closeSync(fd);
    live.add(proc);
    const server = new Server(port, proc, logFile);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      if (proc.exitCode !== null) throw new Error(`DECK_IMPL=${IMPL}：本地服务没起来，退出码 ${proc.exitCode}\n${server.log()}`);
      if (await fetch(`${server.url}/api/mtime`, { signal: AbortSignal.timeout(2_000) }).then(() => true, () => false)) return server;
      await Bun.sleep(50);
    }
    await server.stop();
    throw new Error(`DECK_IMPL=${IMPL}：本地服务 20 秒还没应答\n${server.log()}`);
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  log(): string {
    return existsSync(this.logFile) ? readFileSync(this.logFile, "utf8") : "";
  }

  async call(method: string, path: string, body?: unknown, how: How = {}): Promise<Reply> {
    const r = await fetch(`http://${how.host ?? "127.0.0.1"}:${this.port}${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": how.kind ?? "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await r.text();
    return { status: r.status, body: (r.headers.get("content-type") ?? "").startsWith("application/json") ? JSON.parse(text) : text };
  }

  get(path: string, how?: How): Promise<Reply> {
    return this.call("GET", path, undefined, how);
  }

  post(path: string, body: unknown, how?: How): Promise<Reply> {
    return this.call("POST", path, body, how);
  }

  put(path: string, body: unknown, how?: How): Promise<Reply> {
    return this.call("PUT", path, body, how);
  }

  async save(edits: unknown[], by = "小王"): Promise<any> {
    const r = await this.post("/api/save", { by, edits });
    if (r.status !== 200) throw new Error(`/api/save 回了 ${r.status}：${JSON.stringify(r.body)}`);
    return r.body;
  }

  async section(page: string, lang: string): Promise<string> {
    const r = await this.get(`/api/page?name=${encodeURIComponent(page)}`);
    if (r.status !== 200) throw new Error(`/api/page?name=${page} 回了 ${r.status}：${JSON.stringify(r.body)}`);
    return r.body.secs[lang];
  }

  async find(page: string, lang: string, query: Find): Promise<{ at: At; inner: string }> {
    return locate(await this.section(page, lang), query);
  }

  async at(page: string, lang: string, query: Find): Promise<At> {
    return (await this.find(page, lang, query)).at;
  }

  async stop(): Promise<void> {
    if (!live.delete(this.proc)) return;
    this.proc.kill("SIGTERM");
    const ended = await Promise.race([this.proc.exited.then(() => true), Bun.sleep(10_000).then(() => false)]);
    if (!ended) {
      this.proc.kill("SIGKILL");
      await this.proc.exited;
    }
  }
}

const attr = (n: Element, name: string) => n.attrs.findLast(([k]) => k === name)?.[1];
const has = (n: Element, name: string) => n.attrs.some(([k]) => k === name);

export function locate(section: string, query: Find): { at: At; inner: string } {
  const top = tree(section).children.find(isElement);
  if (!top) throw new Error("这一页没有元素");
  const hits = [...walk(top)].filter(
    n => has(n, "data-e") && (query.tag === undefined || n.tag === query.tag) && (query.text === undefined || norm(textOf(n)) === query.text));
  const node = hits[query.nth ?? 0];
  if (!node) throw new Error(`页面里找不到 ${JSON.stringify(query)}`);
  const text: string[] = [];
  const before: string[] = [];
  const after: string[] = [];
  let passed = false;
  const go = (n: Element, counted: boolean, stamped: boolean, drawn: boolean, inside: boolean) => {
    for (const c of n.children) {
      if (!isElement(c)) {
        if (counted) (inside ? text : passed ? after : before).push(c);
        continue;
      }
      if (c === node) passed = true;
      const nowStamped = stamped || has(c, "data-e");
      const nowDrawn = drawn || has(c, "data-chart");
      go(c, nowStamped && !nowDrawn, nowStamped, nowDrawn, inside || c === node);
    }
  };
  go(top, true, false, false, false);
  return {
    at: { e: Number(attr(node, "data-e")), tag: node.tag, text: text.join(""), before: norm(before.join("")).slice(-30), after: norm(after.join("")).slice(0, 30) },
    inner: section.slice(node.openEnd, node.closeStart),
  };
}

export type Stamped = { e: number; tag: string; text: string; unit: boolean; inNotes: boolean };

export function stamped(section: string): Stamped[] {
  const top = tree(section).children.find(isElement);
  if (!top) return [];
  const inNotes = (n: Element | null): boolean => n !== null && (isNotes(n) || inNotes(n.parent));
  return [...walk(top)]
    .filter(n => has(n, "data-e"))
    .map(n => ({ e: Number(attr(n, "data-e")), tag: n.tag, text: norm(textOf(n)), unit: has(n, "data-t"), inNotes: inNotes(n) }));
}

export async function until<T>(what: string, check: () => Promise<T | undefined | null | false>, seconds = 10): Promise<T> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > deadline) throw new Error(`等了 ${seconds} 秒，${what}还没发生`);
    await Bun.sleep(100);
  }
}

export function builtConfig(html: string): Record<string, any> {
  const m = /^window\.DECK=(.*);$/m.exec(html);
  if (!m) throw new Error("拼出来的网页里找不到 window.DECK");
  return JSON.parse(m[1]!);
}

const CHROMES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
];

export function hasChrome(): boolean {
  const named = ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"].map(n => Bun.which(n));
  return [process.env.CHROME, ...CHROMES, ...named].some(p => !!p && existsSync(p) && statSync(p).isFile());
}
