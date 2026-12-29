import { strFromU8, unzipSync } from "fflate";
import { readFileSync } from "node:fs";

type Xml = { name: string; attrs: Record<string, string>; kids: Xml[]; text: string };
type End = [type: string, w: string, len: string];
type Color = [value: string, alpha: number];

const STYLE = ["sz", "b", "color", "latin", "ea", "cs", "lang", "altLang"] as const;
type Style = (typeof STYLE)[number];
export type Run = {
  text: string;
  sz?: string;
  b?: string;
  color?: Color;
  latin?: string;
  ea?: string;
  cs?: string;
  lang?: string;
  altLang?: string;
};
export type Para = {
  text: string;
  runs: Run[];
  algn?: string;
  marL?: string;
  indent?: string;
  lnSpc?: string;
  spcAft?: string;
  buChar?: string;
};
export type Shape = {
  kind: "sp" | "pic" | "cxnSp" | "grpSp" | "graphicFrame";
  name?: string;
  depth: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  geom?: string | null;
  adj?: Record<string, number>;
  rot?: number;
  flip?: string;
  fill?: Color | null;
  line?: [width: number | null, color: Color | null];
  ends?: [End | null, End | null];
  textbox?: boolean;
  body?: Record<string, string>;
  paras?: Para[];
  text?: string;
  image?: string | null;
  crop?: Record<string, number>;
};
export type Slide = {
  part: string;
  layout?: string;
  hidden: boolean;
  notes: string;
  shapes: Shape[];
};
export type Pptx = { guides: [string, number][]; showGuides?: string; slides: Slide[] };

const EMU = 12700;
const KINDS = new Set<string>(["sp", "pic", "cxnSp", "grpSp", "graphicFrame"]);
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const TOKEN =
  /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\/[^\s>]+\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const local = (name: string) => name.slice(name.indexOf(":") + 1);
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, e: string) =>
    e[0] !== "#"
      ? (ENTITIES[e] ?? whole)
      : String.fromCodePoint(
          e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)),
        ),
  );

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
  Object.entries(el?.attrs ?? {}).find(
    ([k]) => k.includes(":") && !k.startsWith("xmlns") && local(k) === name,
  )?.[1];

function color(el: Xml | undefined): Color | null {
  if (!el) return null;
  const rgb = child(el, "srgbClr");
  if (!rgb) {
    const scheme = child(el, "schemeClr");
    return [scheme ? `scheme:${scheme.attrs.val}` : "?", 1];
  }
  const alpha = child(rgb, "alpha");
  return [rgb.attrs.val!.toUpperCase(), alpha ? Number(alpha.attrs.val) / 100000 : 1];
}

function runProps(rpr: Xml | undefined): Omit<Run, "text"> {
  if (!rpr) return {};
  const { sz, b, lang, altLang } = rpr.attrs;
  const face = (name: string) => child(rpr, name)?.attrs.typeface;
  const props: Omit<Run, "text"> = {
    sz,
    b,
    lang,
    altLang,
    latin: face("latin"),
    ea: face("ea"),
    cs: face("cs"),
    color: color(child(rpr, "solidFill")) ?? undefined,
  };
  return Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined));
}

function paragraphs(tx: Xml | undefined): Para[] {
  return (tx?.kids ?? [])
    .filter(p => p.name === "p")
    .map(p => {
      const para: Para = { text: "", runs: [] };
      const ppr = child(p, "pPr");
      for (const k of ["algn", "marL", "indent"] as const)
        if (ppr?.attrs[k] !== undefined) para[k] = ppr.attrs[k];
      const spacing = child(ppr, "lnSpc")?.kids[0];
      if (spacing) para.lnSpc = spacing.attrs.val + (spacing.name === "spcPct" ? "%" : "pt");
      const after = child(ppr, "spcAft")?.kids[0];
      if (after) para.spcAft = after.attrs.val;
      const bu = child(ppr, "buChar");
      if (bu) para.buChar = bu.attrs.char;
      for (const el of p.kids) {
        const text =
          el.name === "r" || el.name === "fld"
            ? (child(el, "t")?.text ?? "")
            : el.name === "br"
              ? "\n"
              : undefined;
        if (text === undefined) continue;
        para.runs.push({ ...runProps(child(el, "rPr")), text });
        para.text += text;
      }
      return para;
    });
}

function bodyProps(tx: Xml | undefined): Record<string, string> {
  const attrs = child(tx, "bodyPr")?.attrs ?? {};
  return Object.fromEntries(
    ["anchor", "lIns", "rIns", "tIns", "bIns"]
      .filter(k => attrs[k] !== undefined)
      .map(k => [k, attrs[k]!]),
  );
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

function shapes(
  files: Files,
  part: string,
  tree: Xml,
  tf: Transform = [0, 0, 0, 0, 1, 1],
  out: Shape[] = [],
  depth = 0,
): Shape[] {
  const rid = rels(files, part);
  for (const el of tree.kids) {
    if (!KINDS.has(el.name)) continue;
    const sppr = child(el, el.name === "grpSp" ? "grpSpPr" : "spPr");
    const xfrm =
      child(sppr, "xfrm") ?? (el.name === "graphicFrame" ? child(el, "xfrm") : undefined);
    const item: Shape = {
      kind: el.name as Shape["kind"],
      name: find(el, "cNvPr")?.attrs.name,
      depth,
    };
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
      shapes(
        files,
        part,
        el,
        [
          item.x! * EMU,
          item.y! * EMU,
          Number(choff.attrs.x),
          Number(choff.attrs.y),
          sx * tf[4],
          sy * tf[5],
        ],
        out,
        depth + 1,
      );
      continue;
    }
    if (sppr) {
      const geom = child(sppr, "prstGeom");
      item.geom = geom ? geom.attrs.prst : child(sppr, "custGeom") ? "cust" : null;
      if (geom)
        item.adj = Object.fromEntries(
          [...all(geom, "gd")].map(g => [g.attrs.name!, Number(g.attrs.fmla!.split(/\s+/)[1])]),
        );
      if (xfrm) {
        item.rot = Number(xfrm.attrs.rot ?? 0) / 60000;
        item.flip = (xfrm.attrs.flipH === "1" ? "h" : "") + (xfrm.attrs.flipV === "1" ? "v" : "");
      }
      item.fill = color(child(sppr, "solidFill"));
      const ln = child(sppr, "ln");
      if (ln) {
        item.line = [ln.attrs.w ? Number(ln.attrs.w) / EMU : null, color(child(ln, "solidFill"))];
        const end = (e: Xml | undefined): End | null =>
          e && (e.attrs.type ?? "none") !== "none"
            ? [e.attrs.type!, e.attrs.w ?? "med", e.attrs.len ?? "med"]
            : null;
        item.ends = [end(child(ln, "headEnd")), end(child(ln, "tailEnd"))];
      }
    }
    if (el.name === "sp") {
      item.textbox = child(child(el, "nvSpPr"), "cNvSpPr")?.attrs.txBox === "1";
      item.body = bodyProps(child(el, "txBody"));
      item.paras = paragraphs(child(el, "txBody"));
      item.text = item.paras
        .map(p => p.text)
        .join("\n")
        .trim();
    }
    if (el.name === "pic") {
      const target = rid[prefixed(find(el, "blip"), "embed") ?? ""];
      item.image = target
        ? new Bun.CryptoHasher("md5").update(files[target]!).digest("hex").slice(0, 10)
        : null;
      const src = find(el, "srcRect");
      item.crop = Object.fromEntries(
        Object.entries(src?.attrs ?? {}).map(([k, v]) => [k, Number(v) / 1000]),
      );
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
  const guides = (find(pres, "sldGuideLst")?.kids ?? []).map(
    g => [g.attrs.orient || "vert", Number(g.attrs.pos) / 8] as [string, number],
  );
  const showGuides = files["ppt/viewProps.xml"]
    ? find(xml("ppt/viewProps.xml"), "cSldViewPr")?.attrs.showGuides
    : undefined;
  const slides = child(pres, "sldIdLst")!.kids.map(sid => {
    const part = prel[prefixed(sid, "id")!]!;
    const notesPart = Object.values(rels(files, part)).find(v => v.includes("notesSlide"));
    let notes = "";
    if (notesPart) {
      for (const sp of all(xml(notesPart), "sp")) {
        if (find(sp, "ph")?.attrs.type === "body")
          notes = paragraphs(child(sp, "txBody"))
            .map(p => p.text)
            .join("\n");
      }
    }
    const root = xml(part);
    const layoutPart = Object.values(rels(files, part)).find(v => v.includes("slideLayout"));
    const layout = layoutPart ? child(xml(layoutPart), "cSld")?.attrs.name : undefined;
    const tree = child(child(root, "cSld"), "spTree")!;
    return {
      part,
      layout,
      hidden: root.attrs.show === "0",
      notes: notes.trim(),
      shapes: shapes(files, part, tree),
    };
  });
  return { guides, showGuides, slides };
}

export type Kind = "text" | "shape" | "picture" | "line" | "group" | "frame";
export type Pair = [ref: Shape, out: Shape | undefined];
export type Problem = {
  page: number;
  kind: "缺" | "位置" | "形状" | "讲稿";
  shape: string;
  diff: string;
};

const KIND_OF = { pic: "picture", cxnSp: "line", grpSp: "group", graphicFrame: "frame" } as const;
const ADJ: Record<string, Record<string, number>> = {
  triangle: { adj: 50000 },
  chevron: { adj: 50000 },
  homePlate: { adj: 50000 },
  roundRect: { adj: 16667 },
};

export const kind = (s: Shape): Kind =>
  s.kind === "sp" ? (s.textbox ? "text" : "shape") : KIND_OF[s.kind];
export const norm = (text?: string) => (text ?? "").replace(/(^|\n)•\s+/g, "$1").trim();
export const squash = (text?: string) => (text ?? "").replace(/\s+/g, "");
export const zip = <A, B>(a: A[], b: B[]): [A, B][] =>
  a.slice(0, Math.min(a.length, b.length)).map((x, k) => [x, b[k]!]);
const show = (v: unknown) => JSON.stringify(v) ?? "无";

export function match(ref: Shape[], out: Shape[]): Pair[] {
  const pool = out.filter(s => kind(s) !== "group");
  const far = (a: Shape, b: Shape) => Math.abs(a.x! - b.x!) + Math.abs(a.y! - b.y!);
  return ref
    .filter(s => kind(s) !== "group")
    .map((r): Pair => {
      let cands = pool.filter(s => kind(s) === kind(r) && norm(s.text) === norm(r.text));
      if (cands.length === 0 && kind(r) === "text") {
        const first = norm(r.text).split("\n")[0];
        cands = pool.filter(s => kind(s) === "text" && norm(s.text).split("\n")[0] === first);
      }
      const best = cands.reduce<Shape | undefined>(
        (b, s) => (b && far(b, r) <= far(s, r) ? b : s),
        undefined,
      );
      if (best) pool.splice(pool.indexOf(best), 1);
      return [r, best];
    });
}

export const pairs = (ref: Pptx, out: Pptx): Pair[] =>
  zip(ref.slides, out.slides).flatMap(([rs, os]) => match(rs.shapes, os.shapes));

export const textStyle = (paras: Para[]) =>
  paras.map(p => ({
    text: norm(p.text),
    runs: p.runs
      .filter(r => r.text.trim() !== "•")
      .map(r => Object.fromEntries(STYLE.map(k => [k, r[k]])) as Pick<Run, Style>),
    lnSpc: p.lnSpc,
  }));

function shapeDiff(r: Shape, o: Shape): string[] {
  const out: string[] = [];
  const k = kind(r);
  if (k === "shape" && r.geom !== o.geom) out.push(`形状：对照 ${r.geom}  转出来 ${o.geom}`);
  else if (k === "shape") {
    const a = { ...ADJ[r.geom ?? ""], ...r.adj };
    const b = { ...ADJ[o.geom ?? ""], ...o.adj };
    if (Object.keys({ ...a, ...b }).some(n => Math.abs((a[n] ?? 0) - (b[n] ?? 0)) > 100))
      out.push(`调整值：对照 ${show(a)}  转出来 ${show(b)}`);
    const turn = (s: Shape) => [(((s.rot ?? 0) % 360) + 360) % 360, s.flip ?? ""];
    if (!Bun.deepEquals(turn(r), turn(o)))
      out.push(`旋转翻转：对照 ${show(turn(r))}  转出来 ${show(turn(o))}`);
  }
  if (k === "shape" || k === "line") {
    const [rw, rc] = r.line ?? [null, null];
    const [ow, oc] = o.line ?? [null, null];
    if ((rc === null) !== (oc === null) || (rc && Math.abs((rw || 0.75) - (ow || 0.75)) > 0.01))
      out.push(`边线（宽、颜色）：对照 ${show(r.line)}  转出来 ${show(o.line)}`);
  }
  if (k === "line" && !Bun.deepEquals(r.ends ?? [null, null], o.ends ?? [null, null]))
    out.push(`箭头头（起点、终点）：对照 ${show(r.ends)}  转出来 ${show(o.ends)}`);
  return out;
}

export function compare(full: Pptx, out: Pptx, tol = 0.5): Problem[] {
  const ref = full.slides.filter(s => !s.hidden);
  const withNotes = out.slides.some(s => s.notes);
  return zip(ref, out.slides).flatMap(([rs, os], k) => {
    const page = k + 1;
    const found = match(rs.shapes, os.shapes).flatMap(([r, o]): Problem[] => {
      const shape = `${kind(r)} ${show(r.name)} ${show(norm(r.text).slice(0, 20))}`;
      if (!o) return [{ page, kind: "缺", shape, diff: "" }];
      const keys = kind(r) === "text" ? (["x", "y"] as const) : (["x", "y", "w", "h"] as const);
      const d = keys.map(n => [n, Math.round((o[n]! - r[n]!) * 1000) / 1000] as const);
      const moved: Problem[] =
        Math.max(...d.map(([, v]) => Math.abs(v))) > tol
          ? [
              {
                page,
                kind: "位置",
                shape,
                diff: d.map(([n, v]) => `${n}${v >= 0 ? "+" : ""}${v.toFixed(2)}`).join(" "),
              },
            ]
          : [];
      return [
        ...moved,
        ...shapeDiff(r, o).map((diff): Problem => ({ page, kind: "形状", shape, diff })),
      ];
    });
    const notes: Problem[] =
      withNotes && squash(rs.notes) !== squash(os.notes)
        ? [
            {
              page,
              kind: "讲稿",
              shape: "",
              diff: `对照 ${show(rs.notes.slice(0, 40))}  转出来 ${show(os.notes.slice(0, 40))}`,
            },
          ]
        : [];
    return [...found, ...notes];
  });
}
