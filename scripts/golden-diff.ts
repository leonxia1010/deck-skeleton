import { createHash } from "node:crypto";
import { inflateRawSync, inflateSync } from "node:zlib";

export type Item =
  | { kind: "text"; data: string }
  | { kind: "json"; data: unknown; tolerance?: number }
  | { kind: "bytes"; data: { size: number; sha: string } }
  | { kind: "pptx"; data: Buffer }
  | { kind: "png"; data: Buffer }
  | { kind: "font"; data: { css: string; b64: string } };

export type Glyphs = Record<string, [string, number]>;

const ID = /\b[eb][0-9a-f]{11,14}\b/g;
const TIME = /\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?/g;
const DROPPED = new Set(["token", "mtime"]);

export function masker(): (s: string) => string {
  const seen = new Map<string, string>();
  const id = (m: string) => {
    if (!seen.has(m)) seen.set(m, `<编号${seen.size + 1}>`);
    return seen.get(m)!;
  };
  return s => s.replace(ID, id).replace(TIME, "<时间>");
}

export function masked(value: unknown, mask = masker()): unknown {
  if (typeof value === "string") return mask(value);
  if (Array.isArray(value)) return value.map(v => masked(v, mask));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !DROPPED.has(k))
        .map(([k, v]) => [mask(k), masked(v, mask)]),
    );
  return value;
}

export function digest(data: Uint8Array): { size: number; sha: string } {
  return { size: data.length, sha: createHash("sha256").update(data).digest("hex") };
}

const clip = (s: string, n = 80) => (s.length > n ? s.slice(0, n) + "…" : s).replace(/\n/g, "⏎");

export function textDiff(a: string, b: string): string | null {
  if (a === b) return null;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const line = a.slice(0, i).split("\n").length;
  const from = Math.max(0, i - 30);
  return `第 ${line} 行（第 ${i} 字）起：A「${clip(a.slice(from, i + 50))}」 B「${clip(b.slice(from, i + 50))}」`;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function jsonDiff(a: unknown, b: unknown, tolerance = 0, path = "$"): string | null {
  if (typeof a === "number" && typeof b === "number")
    return Math.abs(a - b) <= tolerance ? null : `${path}：A ${a}，B ${b}`;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let k = 0; k < Math.min(a.length, b.length); k++) {
      const d = jsonDiff(a[k], b[k], tolerance, `${path}[${k}]`);
      if (d) return d;
    }
    return a.length === b.length ? null : `${path}：A ${a.length} 项，B ${b.length} 项`;
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a).sort(),
      kb = Object.keys(b).sort();
    const only = [
      ...ka.filter(k => !kb.includes(k)).map(k => `只有 A 有 ${k}`),
      ...kb.filter(k => !ka.includes(k)).map(k => `只有 B 有 ${k}`),
    ];
    if (only.length) return `${path}：${only.join("，")}`;
    for (const k of ka) {
      const d = jsonDiff(a[k], b[k], tolerance, `${path}.${k}`);
      if (d) return d;
    }
    return null;
  }
  if (typeof a === "string" && typeof b === "string")
    return a === b ? null : `${path} ${textDiff(a, b)}`;
  return a === b
    ? null
    : `${path}：A ${clip(JSON.stringify(a) ?? "undefined")}，B ${clip(JSON.stringify(b) ?? "undefined")}`;
}

export function unzip(buf: Buffer): Map<string, Buffer> {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("不是 zip");
  const out = new Map<string, Buffer>();
  let p = buf.readUInt32LE(end + 16);
  for (let k = buf.readUInt16LE(end + 10); k > 0; k--) {
    const method = buf.readUInt16LE(p + 10),
      size = buf.readUInt32LE(p + 20),
      nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    out.set(
      buf.toString("utf8", p + 46, p + 46 + nameLen),
      method === 0 ? Buffer.from(raw) : inflateRawSync(raw),
    );
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) =>
    e[0] === "#"
      ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : (ENTITY[e] ?? m),
  );
const encodeText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const encodeAttr = (s: string) => encodeText(s).replace(/"/g, "&quot;");

function canonTag(tag: string): string {
  if (/^<[?!]/.test(tag) || tag.startsWith("</")) return tag.replace(/\s+>$/, ">");
  const m = /^<([^\s/>]+)([\s\S]*?)(\/?)>$/.exec(tag);
  if (!m) return tag;
  const attrs = [...m[2]!.matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)]
    .map(a => [a[1]!, decode(a[3] ?? a[4] ?? "")] as const)
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
  return `<${m[1]}${attrs.map(([k, v]) => ` ${k}="${encodeAttr(v)}"`).join("")}${m[3]}>`;
}

export function canonXml(xml: string): string {
  const body = xml
    .replace(/^\uFEFF?\s*<\?xml[^>]*\?>\s*/, "")
    .replace(/<(dcterms:(?:created|modified))\b[^>]*>[^<]*<\/\1>/g, "<$1/>");
  const parts = body.split(/(<[^>]*>)/);
  return parts
    .map((p, k) => (k % 2 ? canonTag(p) : encodeText(decode(p))))
    .join("")
    .replace(/<([^\s/>]+)([^>]*)><\/\1>/g, "<$1$2/>");
}

function zipDiff(a: Buffer, b: Buffer, where = ""): string[] {
  const za = unzip(a),
    zb = unzip(b);
  const names = [...new Set([...za.keys(), ...zb.keys()])].sort();
  return names.flatMap(name => {
    const x = za.get(name),
      y = zb.get(name);
    if (!x || !y) return [`${where}${name}：只有 ${x ? "A" : "B"} 有`];
    if (/\.(xml|rels)$/.test(name)) {
      const d = textDiff(canonXml(x.toString("utf8")), canonXml(y.toString("utf8")));
      return d ? [`${where}${name} ${d}`] : [];
    }
    if (name.endsWith(".xlsx")) return zipDiff(x, y, `${where}${name}!`);
    return x.equals(y) ? [] : [`${where}${name}：字节不同（A ${x.length}，B ${y.length}）`];
  });
}

type Png = { width: number; height: number; channels: number; pixels: Buffer };

function decodePng(buf: Buffer): Png {
  let p = 8,
    width = 0,
    height = 0,
    channels = 0;
  const idat: Buffer[] = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p),
      type = buf.toString("ascii", p + 4, p + 8),
      body = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[body[9]!] ?? 0;
      if (body[8] !== 8 || body[12] !== 0 || !channels) throw new Error("截图的 PNG 格式不认识");
    }
    if (type === "IDAT") idat.push(body);
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels,
    pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!,
      row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[y * stride + x - channels]! : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const corner = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels]! : 0;
      const guess = left + up - corner,
        pa = Math.abs(guess - left),
        pb = Math.abs(guess - up),
        pc = Math.abs(guess - corner);
      const predicted = [
        0,
        left,
        up,
        (left + up) >> 1,
        pa <= pb && pa <= pc ? left : pb <= pc ? up : corner,
      ][filter]!;
      pixels[y * stride + x] = (row[x]! + predicted) & 255;
    }
  }
  return { width, height, channels, pixels };
}

function pngDiff(a: Buffer, b: Buffer): string | null {
  if (a.equals(b)) return null;
  const x = decodePng(a),
    y = decodePng(b);
  if (x.width !== y.width || x.height !== y.height)
    return `尺寸不同：A ${x.width}×${x.height}，B ${y.width}×${y.height}`;
  if (x.channels !== y.channels) return `通道数不同：A ${x.channels}，B ${y.channels}`;
  let count = 0,
    x0 = Infinity,
    y0 = Infinity,
    x1 = -1,
    y1 = -1;
  for (let k = 0; k < x.width * x.height; k++) {
    const at = k * x.channels;
    if (x.pixels.compare(y.pixels, at, at + x.channels, at, at + x.channels) === 0) continue;
    const px = k % x.width,
      py = Math.floor(k / x.width);
    count++;
    x0 = Math.min(x0, px);
    y0 = Math.min(y0, py);
    x1 = Math.max(x1, px);
    y1 = Math.max(y1, py);
  }
  return count ? `${count} 个像素不同，在 (${x0},${y0})–(${x1},${y1})` : null;
}

function glyphDiff(a: Glyphs, b: Glyphs): string | null {
  const ka = Object.keys(a),
    kb = Object.keys(b);
  const onlyA = ka.filter(k => !(k in b)),
    onlyB = kb.filter(k => !(k in a));
  const shape = ka.filter(k => k in b && a[k]![0] !== b[k]![0]),
    width = ka.filter(k => k in b && a[k]![1] !== b[k]![1]);
  const ch = (ks: string[]) =>
    ks
      .slice(0, 8)
      .map(k => String.fromCodePoint(Number(k)))
      .join("");
  const parts = [
    onlyA.length && `只有 A 有 ${onlyA.length} 个字（${ch(onlyA)}）`,
    onlyB.length && `只有 B 有 ${onlyB.length} 个字（${ch(onlyB)}）`,
    shape.length && `${shape.length} 个字轮廓不同（${ch(shape)}）`,
    width.length && `${width.length} 个字字宽不同（${ch(width)}）`,
  ].filter(Boolean);
  return parts.length ? parts.join("，") : null;
}

export function diff(
  a: Item,
  b: Item,
  glyphs: Map<string, Glyphs>,
): { diff: string | null; note?: string } {
  if (a.kind !== b.kind) return { diff: `种类不同：A ${a.kind}，B ${b.kind}` };
  switch (a.kind) {
    case "text":
      return { diff: textDiff(a.data, b.data as string) };
    case "json":
      return { diff: jsonDiff(a.data, b.data, a.tolerance ?? 0) };
    case "bytes": {
      const y = b.data as { size: number; sha: string };
      return { diff: a.data.sha === y.sha ? null : `字节不同（A ${a.data.size}，B ${y.size}）` };
    }
    case "pptx": {
      const found = zipDiff(a.data, b.data as Buffer);
      return {
        diff: found.length ? `${found.length} 处：${found.slice(0, 3).join("；")}` : null,
        note: a.data.equals(b.data as Buffer) ? "字节也一样" : "规范化后一样",
      };
    }
    case "png":
      return { diff: pngDiff(a.data, b.data as Buffer) };
    case "font": {
      const y = b.data as { css: string; b64: string };
      const found =
        textDiff(a.data.css, y.css) ?? glyphDiff(glyphs.get(a.data.b64)!, glyphs.get(y.b64)!);
      return { diff: found, note: a.data.b64 === y.b64 ? "字节也一样" : "字节不同" };
    }
  }
}
