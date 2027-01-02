import type { Raw } from "../deck.ts";
import { LINK } from "../web/link.ts";
import { LINE_FACTOR } from "../../pptx/defaults.ts";
import { colorIn, inkOf, rampIn, rampTo, splitTop } from "./color.ts";
import { type Matrix, type Pose, at } from "./matrix.ts";
import {
  contentOf,
  type Env,
  HALF,
  type Line,
  type Part,
  placed,
  px,
  regionOf,
  type RunNote,
  three,
} from "./parts.ts";
import type { Bit, Laid, Node, Pseudo, Rect, Style } from "./seen.ts";

type Slice = { text: string; rect: Rect; bit: Bit; style: Style };
type Holder = { node: Node; pseudo: Pseudo | null; laid: Laid };
export type Passage = Holder & { bits: Bit[]; broken: boolean; marker: Pseudo | null };
export type Fit = { dx: number; dy: number; spacing: number; breaks: boolean };
export const UNFITTED: Fit = { dx: 0, dy: 0, spacing: 0, breaks: false };

const BOLD = 600,
  SPACER = 1,
  SPACE_WIDTH = 0.3,
  STRAIGHT = 0.01,
  FLOWS = new Set(["inline", "contents"]);

const flows = (display: string | undefined) => display === undefined || FLOWS.has(display);
const styleOf = (bit: Bit): Style => bit.pseudo?.style ?? bit.holder.laid!.style;

function holderOf(bit: Bit): Holder | null {
  if (bit.pseudo && !flows(bit.pseudo.style.display))
    return { node: bit.holder, pseudo: bit.pseudo, laid: bit.pseudo };
  let node: Node | null = bit.holder;
  while (node && flows(node.laid?.style.display)) node = node.parent;
  return node?.laid ? { node, pseudo: null, laid: node.laid } : null;
}

function chainTo(bit: Bit, top: Node): Node[] {
  const out: Node[] = [];
  for (let up: Node | null = bit.holder; up && up !== top.parent; up = up.parent) out.push(up);
  return out;
}

export function passagesIn(nodes: readonly Node[]): Passage[] {
  const holders = new Map<object, Holder & { bits: Bit[] }>();
  for (const node of nodes)
    for (const bit of [
      ...node.bits,
      ...node.pseudos.flatMap(p => (p.kind === "marker" ? [] : p.bits)),
    ]) {
      const holder = holderOf(bit);
      if (!holder || styleOf(bit).visibility === "hidden") continue;
      const key = holder.pseudo ?? holder.node,
        had = holders.get(key) ?? holders.set(key, { ...holder, bits: [] }).get(key)!;
      had.bits.push(bit);
    }
  const spots = nodes
    .flatMap(node => [node, ...node.pseudos].map(one => ({ node, one })))
    .flatMap(({ node, one }) => {
      const laid = "laid" in one ? one.laid : one;
      return laid && !flows(laid.style.display) && !("kind" in one && one.kind === "marker")
        ? [{ node, seq: laid.seq, away: ["absolute", "fixed"].includes(laid.style.position!) }]
        : [];
    });
  const out: Passage[] = [];
  for (const holder of holders.values()) {
    const bits = holder.bits.toSorted((a, b) => a.seq - b.seq);
    const groups: Bit[][] = [];
    let last = -1,
      parted = false;
    for (const bit of bits) {
      const apart = last >= 0 && groups.at(-1)!.at(-1)!.holder.step !== bit.holder.step;
      const cut =
        apart ||
        (last >= 0 &&
          spots.some(
            ({ node, seq, away }) =>
              !away &&
              seq > last &&
              seq < bit.seq &&
              node !== holder.node &&
              inside(node, holder.node),
          ));
      if (cut || last < 0) groups.push([]);
      parted ||= cut;
      groups.at(-1)!.push(bit);
      last = bit.seq;
    }
    for (const group of groups)
      if (group.some(b => b.text.trim()))
        out.push({ ...holder, bits: group, broken: parted, marker: null });
  }
  for (const node of nodes) {
    const marker = node.pseudos.find(p => p.kind === "marker" && p.bits.length);
    if (!marker) continue;
    const first = out.find(p => inside(p.node, node) && !p.pseudo);
    if (first && !first.marker) first.marker = marker;
  }
  return out;
}

export function inside(node: Node, top: Node): boolean {
  for (let up: Node | null = node; up; up = up.parent) if (up === top) return true;
  return false;
}

function slicesOf(bits: readonly Bit[]): Slice[] {
  return bits.flatMap(bit =>
    bit.rects.map(({ rect, from, length }) => ({
      text: bit.text.slice(from, from + length),
      rect,
      bit,
      style: styleOf(bit),
    })),
  );
}

function rowsOf(slices: readonly Slice[]): Slice[][] {
  const rows: Slice[][] = [];
  for (const slice of slices) {
    const row = rows.at(-1),
      [x, y, , h] = slice.rect,
      last = row?.at(-1)!.rect;
    const tall = row ? Math.max(...row.map(s => s.rect[3])) : 0,
      big = row?.find(s => s.rect[3] === tall)?.rect;
    if (
      row &&
      Math.abs(y + h / 2 - (big![1] + big![3] / 2)) < Math.max(h, tall) / 2 &&
      x >= last![0] + last![2] - 2
    )
      row.push(slice);
    else rows.push([slice]);
  }
  return rows;
}

export const linesIn = ({ broken }: Passage, bits: readonly Bit[]): string[][] =>
  broken
    ? rowsOf(slicesOf(bits)).map(row => row.map(slice => slice.text))
    : [bits.map(bit => bit.text)];

const lineOf = (row: readonly Slice[], key = ""): Line => {
  const said = row.filter(s => s.text.trim()),
    seen = said.length ? said : row,
    x = Math.min(...seen.map(s => s.rect[0])),
    y = Math.min(...seen.map(s => s.rect[1]));
  return {
    x,
    y,
    w: Math.max(...seen.map(s => s.rect[0] + s.rect[2])) - x,
    h: Math.max(...seen.map(s => s.rect[1] + s.rect[3])) - y,
    text: row.map(s => s.text).join(""),
    key,
  };
};

const lineHeight = (style: Style, tall: number): number =>
  style["line-height"] === "normal" ? tall : px(style["line-height"]);

type Look = { st: string; color?: string; spacing: number; href: string | null; note: RunNote };

export function textPart(
  env: Env,
  passage: Passage,
  m: Matrix,
  pose: Pose,
  opacityOf: (node: Node) => number,
  key: string,
  fits: ReadonlyMap<string, Fit>,
): Part[] {
  const fit = fits.get(key),
    { node, pseudo, laid, bits } = passage,
    u = HALF * pose.scale,
    slices = slicesOf(bits),
    rows = rowsOf(slices);
  if (!rows.length) return [];
  if (passage.broken && rows.length > 1)
    return rows.flatMap((row, r) => {
      const first = row[0]!.bit,
        bitsHere = bits.flatMap(bit => {
          const own = row.filter(s => s.bit === bit);
          return own.length
            ? [
                {
                  ...bit,
                  text: own.map(s => s.text).join(""),
                  rects: [
                    {
                      rect: own[0]!.rect,
                      from: 0,
                      length: own.map(s => s.text).join("").length,
                    },
                  ],
                },
              ]
            : [];
        });
      return first && bitsHere.some(b => b.text.trim())
        ? textPart(
            env,
            { ...passage, bits: bitsHere, marker: null },
            m,
            pose,
            opacityOf,
            `${key}.${r}`,
            fits,
          )
        : [];
    });
  const lines = rows.filter(row => row.some(s => s.text.trim())).map(row => lineOf(row, key)),
    sizeOf = (style: Style) => px(style["font-size"]);
  const ascent = (style: Style) =>
    env.ascents[`${style["font-family"]}|${style["font-weight"]}|${style["font-style"]}`] ?? [
      1.06, 0.34, 0.25,
    ];
  const baseline = (s: Slice) => {
    const [up, down] = ascent(s.style),
      size = sizeOf(s.style);
    return s.rect[1] + (s.rect[3] - (up + down) * size) / 2 + up * size;
  };
  const biggest = Math.max(...slices.filter(s => s.text.trim()).map(s => sizeOf(s.style)));
  const lead = rows[0]!.find(s => sizeOf(s.style) === biggest) ?? rows[0]![0]!,
    [leadUp, leadDown] = ascent(lead.style),
    ground = baseline(lead);
  const pitch =
    rows.length > 1
      ? (baseline(
          rows.at(-1)!.find(s => sizeOf(s.style) === sizeOf(lead.style)) ?? rows.at(-1)![0]!,
        ) -
          ground) /
        (rows.length - 1)
      : lineHeight(lead.style, lead.rect[3]);

  const lookOf = (slice: Slice): Look => {
    const { style, bit } = slice,
      chain = chainTo(bit, node),
      drawn = [style, ...chain.map(n => n.laid?.style ?? {}), laid.style] as Style[],
      has = (name: string) => drawn.some(s => (s["text-decoration-line"] ?? "").includes(name));
    const link = chain.find(n => n.tag === "a" && n.attrs.href)?.attrs.href ?? null,
      font = env.fontOf(bit.holder, style),
      size = sizeOf(style),
      opacity = opacityOf(bit.holder) * (bit.pseudo ? Number(bit.pseudo.style.opacity || 1) : 1),
      clear = colorIn(style["-webkit-text-fill-color"] || style.color!) ?? [0, 0, 0, 1];
    const filled = clear[3] < 0.01 ? rampOn(bit) : null;
    let ramp: RunNote["ramp"] = null,
      color: string | undefined;
    if (filled) {
      const { css, box, holder, size: spread, spot } = filled,
        [w, h] = sizeIn(spread, box),
        parsed = rampIn(css, w, h);
      if (parsed) {
        const row = rows.find(r => r.includes(slice))!,
          line = lineOf(row.filter(s => rampOn(s.bit)?.holder === holder)),
          [sx, sy] = spotIn(spot, box, w, h);
        color = rampTo(
          parsed,
          [box[0] + sx, box[1] + sy, w, h],
          [line.x, line.y, line.w, line.h],
          env.names,
          opacity,
        );
        ramp = { node: holder, css, size: spread };
      }
    }
    const ink = inkOf(filled && !ramp ? [0, 0, 0, 1] : clear, env.names, opacity);
    const st = [
      font.lt === font.ea ? `lt+ea+cs:${font.lt}` : `lt+cs:${font.lt}, ea:${font.ea}`,
      `${three(size * u)}pt`,
      ...(color ? [] : [ink]),
      ...(Number(style["font-weight"]) >= BOLD ? ["bold"] : []),
      ...(style["font-style"] !== "normal" ? ["italic"] : []),
      ...(has("underline") ? ["underline"] : []),
      ...(has("line-through") ? ["strike"] : []),
    ].join(", ");
    return {
      st,
      ...(color ? { color } : {}),
      spacing: px(style["letter-spacing"]) * u + (fit?.spacing ?? 0),
      href: link && LINK.test(link) ? link : null,
      note: {
        node: bit.holder,
        pseudo: bit.pseudo,
        from: [{ node: bit.holder, pseudo: bit.pseudo }],
        color: style.color!,
        ramp,
      },
    };
  };

  const same = (a: RunNote, b: RunNote) =>
    a.pseudo === b.pseudo &&
    env.moverOf(a.node) === env.moverOf(b.node) &&
    !(a.pseudo && env.counting(a.node));
  const runs: Raw[] = [],
    notes: RunNote[] = [];
  const push = (text: string, look: Look, lift: number) => {
    if (!text) return;
    const run: Raw = {
        text,
        st: look.st,
        ...(look.color ? { color: look.color } : {}),
        ...(Math.abs(look.spacing) > 0.004 ? { char_spacing: three(look.spacing) } : {}),
        ...(look.href ? { href: look.href } : {}),
        ...(lift ? { baseline: lift } : {}),
      },
      last = runs.at(-1),
      { text: _, ...now } = run,
      { text: before, ...was } = last ?? { text: "" };
    if (last && JSON.stringify(now) === JSON.stringify(was) && same(look.note, notes.at(-1)!)) {
      last.text = `${before as string}${text}`;
      const first = notes.pop()!;
      notes.push({ ...first, from: [...first.from, ...look.note.from] });
      return;
    }
    runs.push(run);
    notes.push(look.note);
  };
  rows.forEach((row, r) => {
    const base = baseline(
      row.find(s => sizeOf(s.style) === Math.max(...row.map(o => sizeOf(o.style))))!,
    );
    row.forEach((slice, k) => {
      const look = lookOf(slice),
        before = row[k - 1],
        gap = before ? slice.rect[0] - before.rect[0] - before.rect[2] : 0;
      if (gap > 0.6 && before)
        push(
          " ",
          {
            ...look,
            st: look.st.replace(/[\d.]+pt/, `${SPACER}pt`),
            spacing: gap * u - SPACE_WIDTH * SPACER,
            note: { ...look.note, pseudo: null, ramp: null },
          },
          0,
        );
      const up = base - baseline(slice),
        size = sizeOf(slice.style) * 1.5,
        lift = Math.abs(up) > 1 && slice.text.trim() ? Math.round((up / size) * 100) : 0;
      push(
        slice.text,
        lift ? { ...look, st: look.st.replace(/[\d.]+pt/, `${three(size * u)}pt`) } : look,
        lift,
      );
    });
    const next = rows[r + 1];
    if (!next) return;
    const [end, start] = [row.at(-1)!, next[0]!],
      soft =
        end.bit === start.bit &&
        !/\n/.test(
          end.bit.text.slice(
            end.bit.rects.find(x => x.rect === end.rect)!.from,
            start.bit.rects.find(x => x.rect === start.rect)!.from,
          ),
        ),
      wraps = soft || (end.bit !== start.bit && !brokenBetween(end.bit, start.bit, node));
    const at = runs.at(-1)!;
    if (wraps && !fit?.breaks) {
      const gap = end.bit === start.bit ? skipped(end, start) : "";
      at.text = `${at.text as string}${gap}`;
    } else at.text = `${(at.text as string).trimEnd()}\n`;
  });
  if (runs.length) {
    const last = runs.at(-1)!;
    if (!notes.at(-1)!.pseudo && !passage.broken)
      last.text = (last.text as string).trimEnd() || last.text!;
  }

  const inner = contentOf(laid),
    alignment = alignedAs(passage, inner, lines),
    wide = Math.max(...lines.map(l => l.w)),
    left = Math.min(...lines.map(l => l.x)),
    row = lines.length === 1 || !!fit?.breaks;
  const tall = pitch * rows.length,
    top =
      ground - leadUp * sizeOf(lead.style) - (pitch - (leadUp + leadDown) * sizeOf(lead.style)) / 2;
  const roomy = !passage.broken && inner[2] > 0;
  const [bx, bw] =
    alignment === "left"
      ? [left, roomy ? Math.max(inner[0] + inner[2] - left, wide) : wide]
      : roomy && inner[2] >= wide - 1
        ? [inner[0], inner[2]]
        : [left, wide];
  let indent = 0,
    list: string | null = null;
  const marker = passage.marker?.bits[0];
  if (marker && alignment === "left") {
    indent = left - marker.rects[0]!.rect[0];
    if (marker.text.trim() === "•") {
      const style = styleOf(marker),
        [up, , dot] = ascent(style),
        size = sizeOf(style);
      indent += dot * size - discCenter(up * size);
    }
    if (indent > 0) list = `ul, ${marker.text.trim()}`;
  }
  const rect: Rect = [bx - (list ? indent : 0), top, bw + (list ? indent : 0) + 0.02, tall];
  const shift = (r: Rect): Rect => [r[0] + (fit?.dx ?? 0), r[1] + (fit?.dy ?? 0), r[2], r[3]];
  const shown = lines.map(l => {
    const [x, y] = at(m, l.x, l.y);
    return { ...l, x, y, w: l.w * pose.scale, h: l.h * pose.scale };
  });
  return [
    {
      node,
      role: "text",
      order: Math.max(...bits.map(b => b.order)),
      block: {
        tbox: [
          {
            runs: runs as Raw[],
            ...(alignment === "left" ? {} : { alignment }),
            line_spacing: Math.round((pitch / (LINE_FACTOR * maxSize(runs, u))) * 10000) / 10000,
            ...(list ? { list, list_indent: three(indent * u) } : {}),
          },
        ],
        margin: [0, 0, 0, 0],
        ...(row ? { word_wrap: false } : {}),
      },
      ...placed(m, pose, shift(rect)),
      region: regionOf(
        m,
        [
          left,
          Math.min(...lines.map(l => l.y)),
          wide,
          Math.max(...lines.map(l => l.y + l.h)) - Math.min(...lines.map(l => l.y)),
        ],
        2,
      ),
      scale: pose.scale,
      lines: Math.abs(pose.turn) < STRAIGHT ? shown : [],
      notes,
      drawn: null,
      ramp: null,
      pseudo,
      web: null,
    },
  ];
}

const discCenter = (up: number): number => 1 + ((Math.round(up) * 2) / 3 + 1) / 4;

const maxSize = (runs: readonly Raw[], u: number): number =>
  Math.max(...runs.map(run => parseFloat(/([\d.]+)pt/.exec(run.st as string)![1]!))) / u;

function skipped(end: Slice, start: Slice): string {
  const a = end.bit.rects.find(x => x.rect === end.rect)!,
    b = start.bit.rects.find(x => x.rect === start.rect)!;
  return end.bit.text.slice(a.from + a.length, b.from);
}

function brokenBetween(a: Bit, b: Bit, top: Node): boolean {
  const go = (node: Node): boolean =>
    node.kids.some(kid =>
      kid.tag === "br" ? !!kid.laid && kid.laid.seq > a.seq && kid.laid.seq < b.seq : go(kid),
    );
  return go(top);
}

function rampOn(
  bit: Bit,
): { css: string; box: Rect; holder: Node; size: string; spot: string } | null {
  const own = bit.pseudo?.style;
  if (own?.["background-clip"]?.includes("text") && own["background-image"] !== "none")
    return {
      css: splitTop(own["background-image"]!)[0]!,
      box: bit.pseudo!.rect,
      holder: bit.holder,
      size: own["background-size"]!,
      spot: own["background-position"]!,
    };
  for (let up: Node | null = bit.holder; up; up = up.parent) {
    const style = up.laid?.style;
    if (style?.["background-clip"]?.includes("text") && style["background-image"] !== "none")
      return {
        css: splitTop(style["background-image"]!)[0]!,
        box: up.laid!.rect,
        holder: up,
        size: style["background-size"]!,
        spot: style["background-position"]!,
      };
  }
  return null;
}

const sizeIn = (size: string, [, , w, h]: Rect): [number, number] => {
  if (size === "auto" || size === "cover" || size === "contain") return [w, h];
  const [a, b = "auto"] = size.split(" "),
    one = (text: string, whole: number) =>
      text === "auto" ? whole : text.endsWith("%") ? (parseFloat(text) / 100) * whole : px(text);
  return [one(a!, w), one(b, h)];
};
const spotIn = (spot: string, [, , w, h]: Rect, iw: number, ih: number): [number, number] => {
  const [a = "0%", b = "0%"] = spot.split(" "),
    one = (text: string, room: number) =>
      text.endsWith("%") ? (parseFloat(text) / 100) * room : px(text);
  return [one(a, w - iw), one(b, h - ih)];
};

function alignedAs(
  { laid, broken }: Passage,
  inner: readonly [number, number, number, number],
  lines: readonly Line[],
): "left" | "center" | "right" | "justify" {
  if (broken) return "left";
  const said = laid.style["text-align"]!,
    flex = /flex|grid/.test(laid.style.display!),
    wanted = flex ? `${laid.style["justify-content"]} ${laid.style["align-items"]}` : said;
  const mid = lines.every(l => Math.abs(l.x + l.w / 2 - inner[0] - inner[2] / 2) < 1),
    end = lines.every(l => Math.abs(l.x + l.w - inner[0] - inner[2]) < 1);
  if (said === "justify" && !flex) return lines.length > 1 ? "justify" : "left";
  if (/center|space-around|space-evenly/.test(wanted) || said.includes("center"))
    return mid ? "center" : lines.length > 1 ? "center" : "left";
  if (/right|end/.test(wanted) && end) return "right";
  return "left";
}
