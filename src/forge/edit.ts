import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { BadRequest, BrokenFile } from "../deck/error.ts";
import { storedImage, strictBase64, write } from "../deck/edit.ts";
import { Conflict } from "../deck/pages.ts";
import { sha1 } from "../deck/serve.ts";
import { DECK_FILE, type Json, type Raw } from "./deck.ts";
import { formatForge } from "./format.ts";

const OPS = ["text", "bbox", "fill", "image", "delete", "para-add", "para-del", "row-add", "row-del"] as const;
type Op = (typeof OPS)[number];

export type Step = { lang: string; key?: string; at?: number; in?: string; old?: Json; new?: Json };
export type Change = { id: string; ts: string; by: string; op: Op; file: string; lang: string; block: string; steps: Step[] };
type History = { applied: Change[]; undone: Change[] };
type Edit = { file: string; rev: string; lang: string; id: string; op: Op; value?: Json; at?: number; src?: string; data?: string; name?: string; by: string };
type Doc = { file: string; rev: string; raw: Raw; langs: string[] };
type Spot = { list: Raw[]; k: number; in?: string };

const HISTORY = join("review", "changes.json");
const SHAPES = ["rect", "circle", "ellipse", "trapezoid", "chevron", "home_plate", "arrow", "arc", "barc", "pie"];
const KEPT = 16;

const isRaw = (v: Json | undefined): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b);
const label = (file: string, lang: string, id: string) => `${file} 的 ${lang} 里的块 ${id}`;

export class Shown {
  private readonly texts = new Map<string, Map<string, string>>();

  keep(file: string, text: string): string {
    const rev = sha1(text);
    const kept = this.texts.get(file) ?? new Map<string, string>();
    kept.delete(rev);
    kept.set(rev, text);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
    this.texts.set(file, kept);
    return rev;
  }

  text(file: string, rev: string): string | undefined {
    return this.texts.get(file)?.get(rev);
  }
}

function parseRaw(text: string, file: string): Raw {
  let data: Json;
  try {
    data = JSON.parse(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    throw new BrokenFile(`${file} 写坏了，不是合法的 JSON（${e.message}）。改好以后再试`);
  }
  if (!isRaw(data)) throw new BrokenFile(`${file} 最外层要是 {…}`);
  return data;
}

function langsOf(root: string): string[] {
  const langs = parseRaw(readFileSync(join(root, DECK_FILE), "utf8"), DECK_FILE).langs;
  return Array.isArray(langs) ? langs.filter((l): l is string => typeof l === "string") : [];
}

function forgeFiles(root: string): string[] {
  const dir = join(root, "pages");
  const pages = existsSync(dir) ? readdirSync(dir).filter(n => n.endsWith(".forge")).sort() : [];
  return [DECK_FILE, ...pages.map(f => `pages/${f}`)];
}

function checkFile(root: string, file: string): void {
  if (file !== DECK_FILE && !/^pages\/[^/\\]+\.forge$/.test(file)) throw new BadRequest(`file 要写 ${DECK_FILE} 或 pages/某页.forge`);
  if (!existsSync(join(root, file))) throw new Conflict(`${file} 不在了，刷新再改`);
}

function load(root: string, file: string, shown: Shown): Doc {
  checkFile(root, file);
  const text = readFileSync(join(root, file), "utf8");
  return { file, rev: shown.keep(file, text), raw: parseRaw(text, file), langs: langsOf(root) };
}

function store(root: string, doc: Doc, shown: Shown): string {
  const text = formatForge(doc.raw);
  write(join(root, doc.file), text);
  return shown.keep(doc.file, text);
}

function blocksOf(raw: Raw, file: string, lang: string): Raw[] | null {
  const holder = file === DECK_FILE ? raw.master : raw[lang];
  const list = isRaw(holder) ? (file === DECK_FILE ? holder[lang] : holder.blocks) : undefined;
  return Array.isArray(list) ? (list as Raw[]) : null;
}

function find(list: Raw[] | null, id: string, parent?: string): Spot | null {
  for (const [k, b] of (list ?? []).entries()) {
    if (!isRaw(b)) continue;
    if (b.id === id) return { list: list!, k, in: parent };
    const got = Array.isArray(b.group) ? find(b.group as Raw[], id, b.id as string) : null;
    if (got) return got;
  }
  return null;
}

function blockIn(doc: Doc, lang: string, id: string): Raw | undefined {
  const spot = find(blocksOf(doc.raw, doc.file, lang), id);
  return spot?.list[spot.k];
}

function apply(doc: Doc, id: string, steps: readonly Step[], forward: boolean, moved: (lang: string) => string): void {
  const [from, to] = forward ? (["old", "new"] as const) : (["new", "old"] as const);
  for (const step of forward ? steps : [...steps].reverse()) {
    const blocks = blocksOf(doc.raw, doc.file, step.lang);
    const spot = find(blocks, id);
    const block = spot?.list[spot.k];
    const now = step.key === undefined ? block : block?.[step.key];
    if ((step.key !== undefined && !block) || !same(now, step[from])) throw new Conflict(moved(step.lang));
    if (step.key !== undefined) {
      if (step[to] === undefined) delete block![step.key];
      else block![step.key] = step[to]!;
      continue;
    }
    if (spot) spot.list.splice(spot.k, 1);
    if (step[to] === undefined) continue;
    const parent = step.in === undefined ? blocks : (blockIn(doc, step.lang, step.in)?.group as Raw[] | undefined);
    if (!parent) throw new Conflict(moved(step.lang));
    parent.splice(Math.min(step.at ?? parent.length, parent.length), 0, step[to] as Raw);
  }
}

function keyStep(lang: string, block: Raw, key: string, value: Json): Step {
  return key in block ? { lang, key, old: block[key]!, new: value } : { lang, key, new: value };
}

function synced(doc: Doc, edit: Edit, block: Raw, key: string, value: Json): Step[] {
  const twins = doc.langs.filter(l => l !== edit.lang).flatMap(l => {
    const twin = blockIn(doc, l, edit.id);
    return twin && same(twin[key], block[key]) ? [keyStep(l, twin, key, value)] : [];
  });
  return [keyStep(edit.lang, block, key, value), ...twins];
}

function textKey(block: Raw): string {
  if ("tbox" in block) return "tbox";
  if ("preset" in block) return "text";
  const shape = SHAPES.find(k => k in block);
  if (!shape) throw new Conflict(`块 ${block.id} 不是字也不是形状，没有字能改`);
  return shape;
}

function isText(v: Json | undefined): boolean {
  if (typeof v === "string") return true;
  if (Array.isArray(v)) return v.length > 0 && v.every(p => typeof p === "string" || isRaw(p));
  return isRaw(v) && (Array.isArray(v.runs) || typeof v.text === "string");
}

function paras(v: Json | undefined): Json[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return v.split("\n").map(text => ({ text }));
  return v === undefined ? [] : [v];
}

function slot(edit: Edit, size: number, adding: boolean): number {
  const at = edit.at;
  const top = adding ? size : size - 1;
  if (typeof at !== "number" || !Number.isInteger(at) || at < 0 || at > top) throw new BadRequest(`at 要写 0 到 ${top} 的整数`);
  return at;
}

function blankLike(like: Json | undefined, empty: (r: Raw) => Raw): Json {
  return isRaw(like) ? empty(like) : { text: "" };
}

function paraSteps(edit: Edit, block: Raw, adding: boolean): Step[] {
  const key = textKey(block);
  const list = paras(block[key]);
  const at = slot(edit, list.length, adding);
  const next = [...list];
  if (adding) {
    const value = edit.value ?? blankLike(list[Math.max(at - 1, 0)], ({ text: _t, runs: _r, ...rest }) => ({ ...rest, text: "" }));
    if (!isText(value) || Array.isArray(value)) throw new BadRequest("value 要写一段：一串字，或 {\"text\": …}、{\"runs\": […]}");
    next.splice(at, 0, typeof value === "string" ? { text: value } : value);
  } else {
    if (list.length === 1) throw new Conflict("只剩一段了。要删整块，用 delete");
    next.splice(at, 1);
  }
  return [keyStep(edit.lang, block, key, next)];
}

function tableSteps(lang: string, block: Raw, at: number, adding: boolean, given: Json | undefined): Step[] {
  const rows = block.table as Json[];
  const heights = Array.isArray(block.row_heights) && block.row_heights.length === rows.length ? (block.row_heights as number[]) : null;
  const like = Math.max(at - (adding ? 1 : 0), 0);
  const nextRows = [...rows], nextHeights = heights && [...heights];
  let grow = 0;
  if (adding) {
    const value = given ?? blankLike(rows[like], r => ({ ...r, tr: Array.isArray(r.tr) ? r.tr.map(() => "") : [] }));
    if (!isRaw(value) || !Array.isArray(value.tr)) throw new BadRequest("value 要写一行：{\"tr\": [\"…\", \"…\"]}");
    nextRows.splice(at, 0, value);
    if (nextHeights) nextHeights.splice(at, 0, (grow = heights![like]!));
  } else {
    nextRows.splice(at, 1);
    if (nextHeights) grow = -nextHeights.splice(at, 1)[0]!;
  }
  const steps = [keyStep(lang, block, "table", nextRows)];
  if (!nextHeights) return steps;
  steps.push(keyStep(lang, block, "row_heights", nextHeights));
  const box = block.bbox;
  if (Array.isArray(box) && typeof box[3] === "number") steps.push(keyStep(lang, block, "bbox", [...box.slice(0, 3), box[3] + grow]));
  return steps;
}

function rowSteps(doc: Doc, edit: Edit, adding: boolean): Step[] {
  const tables = [edit.lang, ...doc.langs.filter(l => l !== edit.lang)].flatMap(lang => {
    const block = blockIn(doc, lang, edit.id);
    if (block && !Array.isArray(block.table)) throw new Conflict(`${label(doc.file, lang, edit.id)} 不是表格`);
    return block ? [{ lang, block, size: (block.table as Json[]).length }] : [];
  });
  const size = tables[0]!.size;
  if (tables.some(t => t.size !== size)) throw new Conflict(`块 ${edit.id} 的表格行数两种语言不一样（${tables.map(t => `${t.lang} ${t.size} 行`).join("、")}），没${adding ? "加" : "删"}。先把两边改成一样多的行`);
  const at = slot(edit, size, adding);
  if (!adding && size === 1) throw new Conflict("只剩一行了。要删整个表格，用 delete");
  return tables.flatMap(t => tableSteps(t.lang, t.block, at, adding, t.lang === edit.lang ? edit.value : undefined));
}

function imageSrc(root: string, edit: Edit, old: Json | undefined): string {
  if (typeof edit.data === "string") {
    const comma = edit.data.indexOf(",");
    const bytes = comma >= 0 ? strictBase64(edit.data.slice(comma + 1)) : null;
    const head = edit.data.slice(0, Math.max(comma, 0));
    if (!head.startsWith("data:image/") || !bytes?.length) throw new BadRequest("data 要写图片的 data: 网址，如 data:image/png;base64,…");
    return storedImage(root, typeof old === "string" ? old : "", edit.name ?? "image.png", head.slice(5).split(";")[0]!, bytes);
  }
  const src = edit.src;
  if (typeof src !== "string" || !src || isAbsolute(src) || src.split(/[/\\]/).includes("..")) throw new BadRequest("换图要写 src（稿子目录里的路径，如 assets/x.png）或 data");
  if (!existsSync(join(root, src))) throw new Conflict(`${src} 不在稿子目录里`);
  return src;
}

function stepsOf(root: string, doc: Doc, edit: Edit, block: Raw): Step[] {
  switch (edit.op) {
    case "text":
      if (!isText(edit.value)) throw new BadRequest("value 要写字：一串字、{\"runs\": […]}，或段的列表 […]");
      return [keyStep(edit.lang, block, textKey(block), edit.value!)];
    case "bbox": {
      const v = edit.value;
      if (!Array.isArray(v) || v.length !== 4 || !v.every(n => typeof n === "number" && Number.isFinite(n)) || (v[2] as number) < 0 || (v[3] as number) < 0) throw new BadRequest("value 要写 [左, 上, 宽, 高]，单位 pt，宽高不能是负数");
      return synced(doc, edit, block, "bbox", v);
    }
    case "fill":
      if (edit.value !== null && (typeof edit.value !== "string" || !edit.value)) throw new BadRequest("value 要写颜色，如 \"#accent1\"；不填色写 null");
      if (edit.value === null && (block.fill ?? "none") === "none") return [];
      return synced(doc, edit, block, "fill", edit.value ?? "none");
    case "image":
      if (!("image" in block)) throw new Conflict(`块 ${edit.id} 不是图片`);
      return synced(doc, edit, block, "image", imageSrc(root, edit, block.image));
    case "delete":
      return [edit.lang, ...doc.langs.filter(l => l !== edit.lang)].flatMap(lang => {
        const spot = find(blocksOf(doc.raw, doc.file, lang), edit.id);
        return spot ? [{ lang, at: spot.k, ...(spot.in === undefined ? {} : { in: spot.in }), old: spot.list[spot.k]! }] : [];
      });
    case "para-add":
    case "para-del":
      return paraSteps(edit, block, edit.op === "para-add");
    case "row-add":
    case "row-del":
      return rowSteps(doc, edit, edit.op === "row-add");
  }
}

function parseEdit(body: Json): Edit {
  if (!isRaw(body)) throw new BadRequest("要的是一个 JSON 对象");
  for (const k of ["file", "rev", "lang", "id", "op"]) if (typeof body[k] !== "string" || !body[k]) throw new BadRequest(`要写 ${k}`);
  if (!OPS.includes(body.op as Op)) throw new BadRequest(`op 只能是 ${OPS.join("、")}`);
  if (body.by !== undefined && typeof body.by !== "string") throw new BadRequest("by 要写成文字");
  return { ...(body as Omit<Edit, "by">), by: (body.by as string | undefined) ?? "" };
}

function checkRev(doc: Doc, edit: Edit, shown: Shown): void {
  if (edit.rev === doc.rev) return;
  const then = shown.text(doc.file, edit.rev);
  if (then === undefined) throw new Conflict(`${doc.file} 在外面改过了，页面上的还是旧的。刷新看到新内容再改`, doc.rev);
  const old: Doc = { ...doc, raw: parseRaw(then, doc.file) };
  const moved = doc.langs.filter(l => !same(blockIn(old, l, edit.id), blockIn(doc, l, edit.id)));
  if (moved.length) throw new Conflict(`${label(doc.file, moved.join("、"), edit.id)} 在外面改过了，没写。刷新看到新内容再改`, doc.rev);
}

function readHistory(root: string): History {
  const path = join(root, HISTORY);
  if (!existsSync(path)) return { applied: [], undone: [] };
  const data = parseRaw(readFileSync(path, "utf8"), HISTORY);
  if (!Array.isArray(data.applied) || !Array.isArray(data.undone)) throw new BrokenFile(`${HISTORY} 写坏了，要写成 {"applied": […], "undone": […]}`);
  return data as unknown as History;
}

function writeHistory(root: string, history: History): void {
  mkdirSync(join(root, "review"), { recursive: true });
  write(join(root, HISTORY), JSON.stringify(history, null, 2) + "\n");
}

let seq = 0;

function changeId(): string {
  return "c" + Date.now().toString(36) + (seq++ % 1296).toString(36).padStart(2, "0");
}

export type Done = { file: string; rev: string; change: Change | null; undo: Change | null; redo: Change | null };

function done(file: string, rev: string, change: Change | null, history: History): Done {
  return { file, rev, change, undo: history.applied.at(-1) ?? null, redo: history.undone.at(-1) ?? null };
}

export function editState(root: string, shown: Shown): { revs: Record<string, string>; undo: Change | null; redo: Change | null } {
  const history = readHistory(root);
  const revs = Object.fromEntries(forgeFiles(root).map(f => [f, shown.keep(f, readFileSync(join(root, f), "utf8"))]));
  return { revs, undo: history.applied.at(-1) ?? null, redo: history.undone.at(-1) ?? null };
}

export function edit(root: string, body: Json, shown: Shown): Done {
  const e = parseEdit(body);
  const history = readHistory(root);
  const doc = load(root, e.file, shown);
  if (!doc.langs.includes(e.lang)) throw new BadRequest(`lang 只能是 ${doc.langs.join("、")}`);
  checkRev(doc, e, shown);
  const block = blockIn(doc, e.lang, e.id);
  if (!block) throw new Conflict(`${label(e.file, e.lang, e.id)} 不在了，刷新再改`, doc.rev);
  const steps = stepsOf(root, doc, e, block).filter(s => s.key === undefined || !same(s.old, s.new));
  if (!steps.length) return done(e.file, doc.rev, null, history);
  apply(doc, e.id, steps, true, lang => label(e.file, lang, e.id));
  const rev = store(root, doc, shown);
  const change: Change = { id: changeId(), ts: new Date().toISOString().slice(0, 19) + "Z", by: e.by, op: e.op, file: e.file, lang: e.lang, block: e.id, steps };
  history.applied.push(change);
  history.undone = [];
  writeHistory(root, history);
  return done(e.file, rev, change, history);
}

function replay(root: string, shown: Shown, forward: boolean): Done {
  const history = readHistory(root);
  const [from, to] = forward ? [history.undone, history.applied] : [history.applied, history.undone];
  const c = from.at(-1);
  if (!c) throw new Conflict(forward ? "没有能重做的改动" : "没有能撤销的改动");
  const doc = load(root, c.file, shown);
  const verb = forward ? "重做" : "撤销";
  apply(doc, c.block, c.steps, forward, lang => `${label(c.file, lang, c.block)} 在这之后又改过了，${verb}不了。先把它改回去，或者不${verb}这一条`);
  const rev = store(root, doc, shown);
  to.push(from.pop()!);
  writeHistory(root, history);
  return done(c.file, rev, c, history);
}

export const undo = (root: string, shown: Shown) => replay(root, shown, false);
export const redo = (root: string, shown: Shown) => replay(root, shown, true);
