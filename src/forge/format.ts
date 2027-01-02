import type { Json, Raw } from "./deck.ts";
import { isRaw, same } from "./shape.ts";

const LISTS = new Set(["blocks", "notes"]);
const OPEN_DEPTH = 3;

const pad = (depth: number) => "  ".repeat(depth);
const key = (k: string) => JSON.stringify(k);

function inline(v: Json): string {
  if (Array.isArray(v)) return `[${v.map(inline).join(", ")}]`;
  if (isRaw(v))
    return `{${Object.entries(v)
      .map(([k, x]) => `${key(k)}: ${inline(x)}`)
      .join(", ")}}`;
  return JSON.stringify(v);
}

function lines(items: string[], depth: number, ends: "[]" | "{}"): string {
  const [open, close] = [ends[0]!, ends[1]!];
  if (!items.length) return ends;
  return `${open}\n${items.map(i => pad(depth + 1) + i).join(",\n")}\n${pad(depth)}${close}`;
}

function block(b: Json, depth: number): string {
  if (!isRaw(b) || !Array.isArray(b.group)) return inline(b);
  return `{${Object.entries(b)
    .map(([k, x]) => `${key(k)}: ${k === "group" ? list(x as Json[], depth) : inline(x)}`)
    .join(", ")}}`;
}

function list(items: Json[], depth: number): string {
  return lines(
    items.map(b => block(b, depth + 1)),
    depth,
    "[]",
  );
}

function node(v: Json, depth: number, name: string, parent: string, grand = ""): string {
  if (Array.isArray(v) && (LISTS.has(name) || parent === "master" || grand === "layouts"))
    return list(v, depth);
  if (isRaw(v) && depth < OPEN_DEPTH)
    return lines(
      Object.entries(v).map(([k, x]) => `${key(k)}: ${node(x, depth + 1, k, name, parent)}`),
      depth,
      "{}",
    );
  return inline(v);
}

export function formatForge(raw: Raw): string {
  return node(raw, 0, "", "") + "\n";
}

type Span = { start: number; end: number; items: Span[]; heads: number[]; names: string[] | null };
type Part = { from: number; text: string } | { from: -1; fresh: (sep: string) => string };

type Like = (v: Json) => string | undefined;

function scan(text: string): Span {
  let i = 0;
  const ws = () => {
    while (i < text.length && " \t\n\r".includes(text[i]!)) i++;
  };
  const string = () => {
    for (i++; text[i] !== '"'; i += text[i] === "\\" ? 2 : 1);
    i++;
  };
  const value = (): Span => {
    ws();
    const start = i,
      open = text[i];
    if (open !== "{" && open !== "[") {
      if (open === '"') string();
      else while (i < text.length && /[-+.\w]/.test(text[i]!)) i++;
      return { start, end: i, items: [], heads: [], names: null };
    }
    const items: Span[] = [],
      heads: number[] = [],
      names: string[] = [];
    for (i++, ws(); text[i] !== (open === "{" ? "}" : "]"); ws()) {
      if (open === "{") {
        heads.push(i);
        string();
        names.push(JSON.parse(text.slice(heads.at(-1)!, i)));
        ws();
        i++;
      }
      const item = value();
      items.push(item);
      if (open === "[") heads.push(item.start);
      ws();
      if (text[i] === ",") i++;
    }
    i++;
    return { start, end: i, items, heads, names: open === "{" ? names : null };
  };
  return value();
}

function indentAt(text: string, at: number): string {
  return "\n" + text.slice(text.lastIndexOf("\n", at - 1) + 1, at).match(/^[ \t]*/)![0];
}

function fresh(v: Json, sep: string, like: Like): string {
  const nl = sep.lastIndexOf("\n");
  return like(v) ?? (nl < 0 ? inline(v) : block(v, Math.floor((sep.length - nl - 1) / 2)));
}

function joined(text: string, n: Span, parts: Part[], roomy: boolean): string {
  const k = n.items.length,
    open = text[n.start]!,
    close = text[n.end - 1]!;
  if (!parts.length) return open + close;
  const gap = (j: number) =>
    text.slice(j === 0 ? n.start + 1 : n.items[j - 1]!.end, j === k ? n.end - 1 : n.heads[j]);
  const tall = !k && roomy && parts.every(p => p.from < 0);
  const line = indentAt(text, n.start);
  const lead = k ? gap(0) : tall ? line + "  " : "";
  const trail = k ? gap(k) : tall ? line : "";
  const sep = k > 1 ? gap(1) : lead.includes("\n") ? "," + lead : ", ";
  return (
    open +
    lead +
    parts
      .map((p, j) => {
        const prev = parts[j - 1];
        const before = !prev ? "" : p.from > 0 ? gap(p.from) : sep;
        return before + ("text" in p ? p.text : p.fresh(prev ? before : lead));
      })
      .join("") +
    trail +
    close
  );
}

function pairs(old: Json[], next: Json[]): number[] {
  if (old.length === next.length) return next.map((_, j) => j);
  const match = (a: Json, b: Json) =>
    same(a, b) || (isRaw(a) && isRaw(b) && typeof a.id === "string" && a.id === b.id);
  let p = 0,
    s = 0;
  while (p < old.length && p < next.length && match(old[p]!, next[p]!)) p++;
  while (
    s < old.length - p &&
    s < next.length - p &&
    match(old[old.length - 1 - s]!, next[next.length - 1 - s]!)
  )
    s++;
  return next.map((_, j) => (j < p ? j : j >= next.length - s ? old.length - next.length + j : -1));
}

const KEY = /^"(?:[^"\\]|\\.)*"/;
const isDigits = (k: string) => /^(0|[1-9]\d*)$/.test(k);

function keysIn(names: readonly string[], next: Raw): string[] {
  const keys = Object.keys(next),
    digits = names.filter(k => k in next && isDigits(k));
  const [lost, made] = [names.filter(k => !(k in next)), keys.filter(k => !names.includes(k))];
  if (lost.length === 1 && made.length === 1 && [...lost, ...made].some(isDigits))
    return names.map(k => (k === lost[0] ? made[0]! : k));
  if (!digits.length && !made.some(isDigits)) return keys;
  const out = [...keys.filter(k => !isDigits(k)), ...made.filter(isDigits)];
  for (const k of digits)
    out.splice(
      out.indexOf(names.slice(0, names.indexOf(k)).findLast(n => out.includes(n)) ?? "") + 1,
      0,
      k,
    );
  return out;
}

const reshaped = (a: Json, b: Json) =>
  isRaw(a) && isRaw(b) && !same(Object.keys(a).sort(), Object.keys(b).sort());

function emit(
  text: string,
  n: Span,
  old: Json,
  next: Json,
  like: Like,
  path: readonly string[] = [],
): string {
  if (same(old, next)) return text.slice(n.start, n.end);
  const names = n.names;
  if (Array.isArray(old) && Array.isArray(next) && text[n.start] === "[") {
    const kept = pairs(old, next),
      whole = old.length < 2 || kept.every(from => from < 0) ? like(next) : undefined;
    return (
      whole ??
      joined(
        text,
        n,
        kept.map((from, j): Part =>
          from < 0
            ? { from: -1, fresh: sep => fresh(next[j]!, sep, like) }
            : {
                from,
                text:
                  (reshaped(old[from]!, next[j]!) ? like(next[j]!) : undefined) ??
                  emit(text, n.items[from]!, old[from]!, next[j]!, like, path),
              },
        ),
        true,
      )
    );
  }
  if (isRaw(old) && isRaw(next) && names && new Set(names).size === names.length) {
    const keys = keysIn(names, next);
    const roomy = path.length < 2 && text.includes("\n");
    const colon = names.length ? text.slice(n.heads[0], n.items[0]!.start).replace(KEY, "") : ": ",
      named = (k: string) => like(k) ?? key(k);
    const renamed = (j: number) => keys.length === names.length && !(names[j]! in next);
    return joined(
      text,
      n,
      keys.map((k, j): Part => {
        const from = names.includes(k) ? names.indexOf(k) : renamed(j) ? j : -1;
        if (from < 0)
          return {
            from: -1,
            fresh: sep =>
              `${named(k)}${colon}${like(next[k]!) ?? (roomy && sep.includes("\n") ? node(next[k]!, path.length + 1, k, path.at(-1) ?? "", path.at(-2)) : inline(next[k]!))}`,
          };
        const head = text.slice(n.heads[from], n.items[from]!.start);
        return {
          from,
          text:
            (names[from] === k ? head : head.replace(KEY, () => named(k))) +
            emit(text, n.items[from]!, old[names[from]!]!, next[k]!, like, [...path, k]),
        };
      }),
      roomy,
    );
  }
  return fresh(next, indentAt(text, n.start), like);
}

export function patchForge(text: string, raw: Raw, like: Like = () => undefined): string {
  const was: Json = JSON.parse(text),
    root = scan(text);
  return text.slice(0, root.start) + emit(text, root, was, raw, like) + text.slice(root.end);
}

function valueIn(text: string): Json | undefined {
  try {
    return JSON.parse(text);
  } catch (e) {
    if (e instanceof SyntaxError) return undefined;
    throw e;
  }
}

export function likeIn(texts: readonly string[]): Like {
  const found = new Map<string, string>();
  const keep = (text: string, n: Span, v: Json): void => {
    const own = text.slice(n.start, n.end);
    if (own !== inline(v)) found.set(JSON.stringify(v), own);
    if (Array.isArray(v)) n.items.forEach((item, k) => keep(text, item, v[k]!));
    else if (isRaw(v) && new Set(n.names).size === n.items.length)
      n.items.forEach((item, k) => {
        const name = n.names![k]!,
          said = KEY.exec(text.slice(n.heads[k], item.start))![0];
        if (said !== key(name)) found.set(key(name), said);
        keep(text, item, v[name]!);
      });
  };
  for (const text of texts) {
    const value = valueIn(text);
    if (value !== undefined) keep(text, scan(text), value);
  }
  return v => found.get(JSON.stringify(v));
}

export function laidIn(text: string, other: string): string[] {
  const raw = JSON.parse(text);
  if (patchForge(other, raw) === text) return [];
  const like = likeIn([text]),
    used = new Set<string>();
  patchForge(other, raw, v => {
    const own = like(v);
    if (own !== undefined) used.add(own);
    return own;
  });
  return [...used];
}
