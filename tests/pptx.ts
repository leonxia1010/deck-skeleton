import { strFromU8, unzipSync } from "fflate";
import { readFileSync } from "node:fs";

type Xml = { name: string; attrs: Record<string, string>; kids: Xml[]; text: string };
type End = [type: string, w: string, len: string];

export type Run = { text: string; lang?: string; altLang?: string };
export type Para = { text: string; runs: Run[]; buChar?: string };
export type Shape = {
  kind: string;
  name?: string;
  depth: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  geom?: string | null;
  adj?: Record<string, number>;
  rot?: number;
  line?: [width: number | null, color: string | null];
  ends?: [End | null, End | null];
  paras?: Para[];
  text?: string;
  image?: string | null;
  crop?: Record<string, number>;
};
export type Slide = { part: string; notes: string; shapes: Shape[] };
export type Pptx = { guides: [string, number][]; showGuides?: string; slides: Slide[] };

const EMU = 12700;
const KINDS = new Set(["sp", "pic", "cxnSp", "grpSp", "graphicFrame"]);
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const TOKEN = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\/[^\s>]+\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const local = (name: string) => name.slice(name.indexOf(":") + 1);
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, e: string) =>
    e[0] !== "#" ? ENTITIES[e] ?? whole : String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))));

function parse(xml: string): Xml {
  const root: Xml = { name: "", attrs: {}, kids: [], text: "" };
  const stack = [root];
  for (const m of xml.matchAll(TOKEN)) {
    const top = stack.at(-1)!;
    const [token, cdata, open, attrs, selfClosing, text] = m;
    if (cdata !== undefined) top.text += cdata;
    else if (text !== undefined) top.text += decode(text);
    else if (open !== undefined) {
      const el: Xml = { name: local(open), attrs: {}, kids: [], text: "" };
      for (const a of (attrs ?? "").matchAll(ATTR)) el.attrs[a[1]!] = decode(a[2] ?? a[3] ?? "");
      top.kids.push(el);
      if (!selfClosing) stack.push(el);
    } else if (token.startsWith("</")) stack.pop();
  }
  return root.kids[0]!;
}

const child = (el: Xml | undefined, name: string) => el?.kids.find(k => k.name === name);

function find(el: Xml | undefined, name: string): Xml | undefined {
  for (const k of el?.kids ?? []) {
    if (k.name === name) return k;
    const deeper = find(k, name);
    if (deeper) return deeper;
  }
  return undefined;
}

function* all(el: Xml, name: string): Generator<Xml> {
  for (const k of el.kids) {
    if (k.name === name) yield k;
    yield* all(k, name);
  }
}

const prefixed = (el: Xml | undefined, name: string) =>
  Object.entries(el?.attrs ?? {}).find(([k]) => k.includes(":") && !k.startsWith("xmlns") && local(k) === name)?.[1];

function color(el: Xml | undefined): string | null {
  if (!el) return null;
  const rgb = child(el, "srgbClr");
  if (rgb) return rgb.attrs.val!.toUpperCase();
  const scheme = child(el, "schemeClr");
  return scheme ? `scheme:${scheme.attrs.val}` : "?";
}

function paragraphs(tx: Xml | undefined): Para[] {
  return (tx?.kids ?? []).filter(p => p.name === "p").map(p => {
    const para: Para = { text: "", runs: [] };
    const bu = child(child(p, "pPr"), "buChar");
    if (bu) para.buChar = bu.attrs.char;
    for (const el of p.kids) {
      const text = el.name === "r" || el.name === "fld" ? child(el, "t")?.text ?? "" : el.name === "br" ? "\n" : undefined;
      if (text === undefined) continue;
      const props = child(el, "rPr")?.attrs ?? {};
      para.runs.push({ text, lang: props.lang, altLang: props.altLang });
      para.text += text;
    }
    return para;
  });
}

type Files = Record<string, Uint8Array>;

function rels(files: Files, part: string): Record<string, string> {
  const cut = part.lastIndexOf("/");
  const dir = part.slice(0, cut);
  const path = `${dir}/_rels/${part.slice(cut + 1)}.rels`;
  if (!files[path]) return {};
  const out: Record<string, string> = {};
  for (const r of parse(strFromU8(files[path])).kids) {
    const target = r.attrs.Target!;
    if (r.attrs.TargetMode === "External") {
      out[r.attrs.Id!] = target;
      continue;
    }
    const stack: string[] = [];
    for (const p of `${dir}/${target}`.split("/")) {
      if (p === "..") stack.pop();
      else if (p && p !== ".") stack.push(p);
    }
    out[r.attrs.Id!] = stack.join("/");
  }
  return out;
}

type Transform = [x0: number, y0: number, cx: number, cy: number, kx: number, ky: number];

function shapes(files: Files, part: string, tree: Xml, tf: Transform = [0, 0, 0, 0, 1, 1], out: Shape[] = [], depth = 0): Shape[] {
  const rid = rels(files, part);
  for (const el of tree.kids) {
    if (!KINDS.has(el.name)) continue;
    const sppr = child(el, el.name === "grpSp" ? "grpSpPr" : "spPr");
    const xfrm = child(sppr, "xfrm") ?? (el.name === "graphicFrame" ? child(el, "xfrm") : undefined);
    const item: Shape = { kind: el.name, name: find(el, "cNvPr")?.attrs.name, depth };
    const off = child(xfrm, "off");
    const ext = child(xfrm, "ext");
    if (off && ext) {
      const [x0, y0, cx, cy, kx, ky] = tf;
      item.x = (x0 + (Number(off.attrs.x) - cx) * kx) / EMU;
      item.y = (y0 + (Number(off.attrs.y) - cy) * ky) / EMU;
      item.w = (Number(ext.attrs.cx) * kx) / EMU;
      item.h = (Number(ext.attrs.cy) * ky) / EMU;
    }
    if (el.name === "grpSp") {
      const choff = child(xfrm, "chOff")!;
      const chext = child(xfrm, "chExt")!;
      const sx = Number(ext!.attrs.cx) / Math.max(1, Number(chext.attrs.cx));
      const sy = Number(ext!.attrs.cy) / Math.max(1, Number(chext.attrs.cy));
      out.push(item);
      shapes(files, part, el, [item.x! * EMU, item.y! * EMU, Number(choff.attrs.x), Number(choff.attrs.y), sx * tf[4], sy * tf[5]], out, depth + 1);
      continue;
    }
    if (sppr) {
      const geom = child(sppr, "prstGeom");
      item.geom = geom ? geom.attrs.prst : child(sppr, "custGeom") ? "cust" : null;
      if (geom) item.adj = Object.fromEntries([...all(geom, "gd")].map(g => [g.attrs.name!, Number(g.attrs.fmla!.split(/\s+/)[1])]));
      if (xfrm) item.rot = Number(xfrm.attrs.rot ?? 0) / 60000;
      const ln = child(sppr, "ln");
      if (ln) {
        item.line = [ln.attrs.w ? Number(ln.attrs.w) / EMU : null, color(child(ln, "solidFill"))];
        const end = (e: Xml | undefined): End | null =>
          e && (e.attrs.type ?? "none") !== "none" ? [e.attrs.type!, e.attrs.w ?? "med", e.attrs.len ?? "med"] : null;
        item.ends = [end(child(ln, "headEnd")), end(child(ln, "tailEnd"))];
      }
    }
    if (el.name === "sp") {
      item.paras = paragraphs(child(el, "txBody"));
      item.text = item.paras.map(p => p.text).join("\n").trim();
    }
    if (el.name === "pic") {
      const target = rid[prefixed(find(el, "blip"), "embed") ?? ""];
      item.image = target ? new Bun.CryptoHasher("md5").update(files[target]!).digest("hex").slice(0, 10) : null;
      const src = find(el, "srcRect");
      item.crop = Object.fromEntries(Object.entries(src?.attrs ?? {}).map(([k, v]) => [k, Number(v) / 1000]));
    }
    out.push(item);
  }
  return out;
}

export function readPptx(path: string): Pptx {
  const files = unzipSync(readFileSync(path));
  const xml = (part: string) => parse(strFromU8(files[part]!));
  const pres = xml("ppt/presentation.xml");
  const prel = rels(files, "ppt/presentation.xml");
  const guides = (find(pres, "sldGuideLst")?.kids ?? []).map(g => [g.attrs.orient || "vert", Number(g.attrs.pos) / 8] as [string, number]);
  const showGuides = files["ppt/viewProps.xml"] ? find(xml("ppt/viewProps.xml"), "cSldViewPr")?.attrs.showGuides : undefined;
  const slides = child(pres, "sldIdLst")!.kids.map(sid => {
    const part = prel[prefixed(sid, "id")!]!;
    const notesPart = Object.values(rels(files, part)).find(v => v.includes("notesSlide"));
    let notes = "";
    if (notesPart) {
      for (const sp of all(xml(notesPart), "sp")) {
        if (find(sp, "ph")?.attrs.type === "body") notes = paragraphs(child(sp, "txBody")).map(p => p.text).join("\n");
      }
    }
    const tree = child(child(xml(part), "cSld"), "spTree")!;
    return { part, notes: notes.trim(), shapes: shapes(files, part, tree) };
  });
  return { guides, showGuides, slides };
}
