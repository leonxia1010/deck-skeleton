import type { Json, Raw } from "../deck.ts";
import { Writer } from "../../deck/topptx.ts";
import { grown, meets, outward, SLIDE, union, within } from "./box.ts";
import { colorIn, hexOf, splitTop } from "./color.ts";
import { drawable, drawnPart } from "./drawing.ts";
import {
  type Clip,
  groundOf,
  knowSize,
  pictureIn,
  radiiOf,
  shadowsIn,
  withShadow,
} from "./ground.ts";
import { NOWHERE } from "./keep.ts";
import { cover, IDENTITY, type Matrix, type Pose, times } from "./matrix.ts";
import { moveOf, posesOf, STILL, swept } from "./moves.ts";
import {
  contentOf,
  type Env,
  HALF,
  type Part,
  placed,
  poseIn,
  px,
  regionOf,
  stepOf,
} from "./parts.ts";
import type { Bit, Laid, Node, Pseudo, Rect, Seen, Style } from "./seen.ts";
import { tablePart } from "./tables.ts";
import { type Fit, inside, type Passage, passagesIn, textPart } from "./text.ts";

export type Way = "shell" | "whole" | "picture" | "cells" | "spread";
export type Fate = { way: Way; why: string };
export type Fates = Map<string, Fate>;
export type Fits = Map<string, Fit>;

const LIVE: Readonly<Record<string, string>> = {
    video: "视频",
    audio: "声音",
    canvas: "脚本画的图",
    iframe: "套在里面的网页",
    object: "套在里面的网页",
    embed: "套在里面的网页",
    input: "能填的控件",
    textarea: "能填的控件",
    select: "能选的控件",
    progress: "进度条",
    meter: "进度条",
    details: "能展开的一段",
    marquee: "滚动的字",
    math: "公式",
  },
  SILENT = new Set(["script", "style", "br", "template", "link", "meta", "title", "noscript"]);

export const keyOf = (node: Node): string =>
  node.e ?? (node.cls.includes("pgno") ? "pgno" : `q${node.q}`);
const fitKey = (part: Pick<Part, "node" | "pseudo">, k: number): string =>
  `${keyOf(part.node)}${part.pseudo?.kind ?? ""}/${k}`;

const later = (node: Node, top: Node): boolean => (node.step ?? 0) > (top.step ?? 0);
const apartIn = (top: Node, from: Node = top): Node[] =>
  from.kids.flatMap(kid => (later(kid, top) ? [kid] : apartIn(top, kid)));
export function gridOf(node: Node): Node | null {
  for (let up = node.parent; up; up = up.parent)
    if (up.tag === "table") return apartIn(up).length ? up : null;
  return null;
}
export const holding = ({ node: top, web }: Part, node: Node): boolean =>
  inside(node, web?.only ?? top) && !web?.apart.some(kid => inside(node, kid));
export function entryOf(node: Node, top: Node): Node {
  let up = node;
  while (up !== top && up.parent && up.parent !== top && up.parent.step === node.step)
    up = up.parent;
  return up;
}

const inverse = ([a, b, c, d, e, f]: Matrix): Matrix => {
  const k = a * d - b * c;
  return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k];
};

const NO_FILTER =
    /^(none|((blur\(0px\)|(brightness|contrast|saturate|opacity)\(1\)|(grayscale|sepia|invert)\(0\)|hue-rotate\(0deg\))\s*)+)$/,
  NO_CLIP = /^(none|inset\(0(px|%)?( 0(px|%)?)*\))$/;

function oddIn(node: Node, { style }: Laid): string {
  if (!NO_FILTER.test(style.filter!)) return "滤镜";
  if (style["mask-image"] !== "none") return "蒙版";
  if (style["mix-blend-mode"] !== "normal") return "和底下混色";
  if (style["backdrop-filter"] !== "none") return "毛玻璃";
  if (style["text-shadow"] !== "none" && node.bits.length) return "字带阴影";
  if (NO_CLIP.test(style["clip-path"]!)) return "";
  const filled = node.kids.length || node.bits.length || node.pseudos.length;
  return !filled && style["clip-path"]!.startsWith("polygon(") ? "" : "裁出来的形状";
}

export function wholeOf(node: Node): Node {
  let top = node;
  for (let up = node.parent; up; up = up.parent) if (up.tag === "svg") top = up;
  return top;
}

const blurOf = (style: Style | undefined): number => {
  const said = style?.filter ?? "none";
  return said === "none"
    ? 0
    : [...said.matchAll(/blur\(([\d.]+)px\)/g)].reduce((sum, m) => sum + Number(m[1]) * 3, 0) +
        [...said.matchAll(/drop-shadow\((?:rgba?\([^)]*\)|color\([^)]*\))?([^)]*)\)/g)].reduce(
          (sum, m) =>
            sum + (m[1]!.match(/-?[\d.]+/g) ?? []).reduce((s, v) => s + Math.abs(+v), 0) * 2,
          0,
        );
};
const hazeOver = (node: Node): number =>
  node.parent ? blurOf(node.parent.laid?.style) + hazeOver(node.parent) : 0;
const outOf = (style: Style | undefined): number =>
  blurOf(style) +
  Math.max(
    0,
    ...shadowsIn(style?.["box-shadow"])
      .filter(s => !s.inset)
      .map(s => Math.hypot(s.x, s.y) + s.blur + Math.max(0, s.spread)),
    ...(style?.["text-shadow"] && style["text-shadow"] !== "none"
      ? shadowsIn(style["text-shadow"]).map(s => Math.hypot(s.x, s.y) + s.blur)
      : [0]),
  );

export function reachOf(seen: Seen, top: Node, shell = false, from: Node = top): Rect {
  const frame = top.parent?.m ?? IDENTITY,
    back = inverse(frame),
    haze = hazeOver(from),
    all: { rect: Rect; node: Node }[] = [];
  const go = (node: Node) => {
    if (node.laid && node.laid.style.visibility !== "hidden") {
      const m = node.m ?? frame,
        out = haze + outOf(node.laid.style);
      all.push({ node, rect: cover(times(back, m), grown(node.laid.rect, out)) });
      for (const pseudo of node.pseudos)
        all.push({
          node,
          rect: cover(times(back, pseudo.m ?? m), grown(pseudo.rect, haze + outOf(pseudo.style))),
        });
      if (!shell)
        for (const bit of node.bits)
          for (const { rect } of bit.rects)
            all.push({ node, rect: cover(times(back, m), grown(rect, haze)) });
    }
    if (shell || (node.laid && node !== top && clips(node.laid.style) && !node.pseudos.length))
      return;
    node.kids.forEach(go);
  };
  go(from);
  let reach = all.map(one => one.rect);
  for (const poses of [
    ...seen.motions.map(m => ({ q: m.q, props: posesOf([m], []) })),
    ...seen.hovers.map(h => ({ q: h.subject, props: posesOf([], [h]) })),
  ]) {
    const mover = seen.nodes[poses.q]!;
    if (!inside(mover, from) || !mover.laid) continue;
    const own = all.filter(one => inside(one.node, mover)).map(one => one.rect);
    if (!own.length) continue;
    for (const props of poses.props) {
      const move = moveOf(props, mover.laid.rect),
        out =
          outOf({ "box-shadow": props["box-shadow"] ?? "none", filter: props.filter ?? "none" }) ||
          0;
      reach = [
        ...reach,
        ...(move === null
          ? [SLIDE]
          : [grown(swept(union(own), mover.laid.rect, move ?? STILL), out)]),
        ...(["left", "top", "width", "height", "right", "bottom", "offset-distance"].some(
          p => p in props,
        )
          ? [SLIDE]
          : []),
      ];
    }
  }
  const whole = union(reach.length ? reach : [top.laid?.rect ?? [0, 0, 0, 0]]);
  const still = Math.abs(frame[1]) < 1e-6 && Math.abs(frame[0] - 1) < 1e-6;
  return outward(still ? within(whole, [-frame[4], -frame[5], SLIDE[2], SLIDE[3]]) : whole);
}

const clips = (style: Style) =>
  style["overflow-x"] !== "visible" || style["overflow-y"] !== "visible";

const FAINTEST = 0.004;

export function unseen(node: Node, bit: Bit): boolean {
  const { m } = bit.pseudo ?? node,
    style = bit.pseudo?.style ?? bit.holder.laid?.style ?? {},
    color = colorIn(style["-webkit-text-fill-color"] || style.color || "");
  if (!m || !px(style["font-size"])) return true;
  let opacity = bit.pseudo ? Number(bit.pseudo.style.opacity || 1) : 1,
    left = bit.rects.map(({ rect }) => within(regionOf(m, rect), SLIDE));
  let inked = (color?.[3] ?? 1) > FAINTEST;
  for (let up: Node | null = bit.holder; up; up = up.parent) {
    if (!up.laid) continue;
    const { laid } = up;
    opacity *= Number(laid.style.opacity);
    inked ||= laid.style["background-clip"]!.includes("text");
    if (clips(laid.style) && up.m) {
      const frame = regionOf(up.m, laid.rect);
      left = left.map(rect => within(rect, frame));
    }
  }
  return opacity <= FAINTEST || !inked || left.every(([, , w, h]) => w <= 0 || h <= 0);
}

export type Read = { parts: Part[]; asks: { node: Node; fate: Fate }[]; passages: Passage[] };

export function nativeOf(
  env: Env,
  seen: Seen,
  fates: Fates,
  fits: Fits,
  frames: ReadonlyMap<string, Rect> = new Map(),
): Read {
  const parts: Part[] = [],
    asks: Read["asks"] = [],
    passages = passagesIn(seen.nodes),
    taken = new Set<Passage>();
  const ask = (node: Node, way: Way, why: string) => {
    const top = wholeOf(node);
    asks.push({ node: top, fate: { way: top === node ? way : "whole", why } });
  };
  for (const node of seen.nodes)
    if (node.natural && node.attrs.src) knowSize(env, node.attrs.src, node.natural);
  const fades = new Map<Node, number>();
  const opacityOf = (node: Node): number => {
    const known = fades.get(node);
    if (known !== undefined) return known;
    const own = node.laid ? Number(node.laid.style.opacity) : 1,
      all = own * (node.parent ? opacityOf(node.parent) : 1);
    fades.set(node, all);
    return all;
  };
  const add = (made: Part[] | Part | string | null, node: Node, way: Way = "shell"): void => {
    if (typeof made === "string") {
      if (made) ask(node, way, made);
    } else if (made) parts.push(...(Array.isArray(made) ? made : [made]));
  };

  const steady = (node: Node): Node => {
    let top = node;
    while (
      top.parent?.parent &&
      (() => {
        const pose = poseIn(top.parent.m);
        return !pose || Math.abs(pose.scale - 1) > 0.001;
      })()
    )
      top = top.parent;
    return top;
  };

  const live = (node: Node, shell: boolean, why: string): void => {
    const grid = shell ? null : gridOf(node),
      top = steady(grid && grid.step !== node.step ? grid : node);
    if (top === node) piece(node, null, shell, why);
    else if (top.step === node.step) ask(top, "whole", why);
    else piece(top, node, false, why);
  };

  const piece = (node: Node, only: Node | null, shell: boolean, why: string): void => {
    if (!node.laid) return void (node.parent && ask(node.parent, "whole", why));
    const above = node.parent?.m ?? IDENTITY,
      pose = poseIn(above)!,
      from = only ?? node,
      window = reachOf(seen, node, shell, from),
      apart = shell ? [] : apartIn(from);
    for (const kid of apart) {
      const svg = wholeOf(kid);
      if (svg === kid) visit(kid, frame);
      else piece(steady(svg), kid, false, why);
    }
    if (!shell) for (const one of passages) lateWords(one, from, apart);
    if (window[2] <= 0 || window[3] <= 0) return;
    parts.push({
      node,
      role: "web",
      order: (from.laid ?? node.laid).order,
      block: {},
      ...placed(above, pose, window),
      region: regionOf(above, window),
      scale: 1,
      lines: [],
      notes: [],
      drawn: only && { node: only, unit: 1 },
      ramp: null,
      pseudo: null,
      web: { shell, why, apart, only },
    });
  };

  const lateWords = (passage: Passage, top: Node, apart: readonly Node[]): void => {
    const { node, pseudo, bits } = passage,
      kid = apart.find(one => inside(bits[0]!.holder, one));
    if (!kid || !inside(node, top) || inside(node, kid)) return;
    const pose = poseIn((pseudo ?? node).m);
    if (pose) words(node, pseudo, (pseudo ?? node).m!, pose, passage);
    else live(kid, false, "倾斜、翻转或拉歪了");
  };

  const words = (
    node: Node,
    pseudo: Pseudo | null,
    m: Matrix,
    pose: Pose,
    only: Passage | null = null,
  ): void => {
    const own = passages.filter(p => p.node === node && p.pseudo === pseudo && !taken.has(p));
    own.forEach((passage, k) => {
      if (only && passage !== only) return;
      const { holder } = passage.bits[0]!;
      if (holder.step !== node.step && fates.get(keyOf(entryOf(holder, node)))?.way === "whole")
        return;
      if (passage.bits.every(bit => unseen(node, bit))) return;
      if (/vertical|sideways/.test(passage.laid.style["writing-mode"]!))
        return void ask(node, "whole", "竖排的字");
      parts.push(...textPart(env, passage, m, pose, opacityOf, fitKey({ node, pseudo }, k), fits));
    });
  };

  const solid = (laid: Laid): boolean => {
    const { style } = laid;
    return (
      (colorIn(style["background-color"]!)?.[3] ?? 1) > 0 ||
      (style["background-image"] !== "none" &&
        !splitTop(style["background-clip"]!).every(c => c === "text")) ||
      ["top", "right", "bottom", "left"].some(
        side =>
          !["none", "hidden"].includes(style[`border-${side}-style`]!) &&
          px(style[`border-${side}-width`]) > 0,
      ) ||
      style["box-shadow"] !== "none"
    );
  };

  const visit = (node: Node, clip: Clip): void => {
    if (SILENT.has(node.tag)) return;
    const laid = node.laid && withShadow(node.laid);
    if (!laid) {
      for (const p of node.pseudos) if (p.kind !== "marker") pseudoOf(node, p, clip);
      return node.kids.forEach(kid => visit(kid, clip));
    }
    const fate = fates.get(keyOf(node)),
      hidden = laid.style.visibility === "hidden",
      pose = poseIn(node.m);
    if (fate?.way === "whole") return live(node, false, fate.why);
    if (opacityOf(node) <= 0.004) return;
    if (!pose) return void ask(node, "whole", "倾斜、翻转或拉歪了");
    const odd = oddIn(node, laid);
    if (odd) return void ask(node, "whole", odd);
    if (LIVE[node.tag] && !hidden) return void ask(node, "whole", LIVE[node.tag]!);
    const m = node.m!,
      opacity = opacityOf(node);
    const slide = !node.parent;
    if (node.chart) {
      parts.push(...chartParts(env, node, m, pose, frames.get(keyOf(node)) ?? laid.rect));
      return;
    }
    if (!hidden && !(slide && plainGround(laid)) && (solid(laid) || fate?.way === "shell")) {
      if (fate?.way === "shell") live(node, true, fate.why);
      else if (!(node.tag === "table" && laid.style["border-collapse"] === "collapse"))
        add(groundOf(env, node, laid, null, m, pose, opacity, clip), node);
      else
        add(
          groundOf(env, node, { ...laid, style: bare(laid.style) }, null, m, pose, opacity, clip),
          node,
        );
    }
    if (fate?.way !== "shell")
      for (const p of node.pseudos) if (p.kind === "before") pseudoOf(node, p, clip);
    const frame = contentOf(laid),
      inner: Clip = clips(laid.style)
        ? {
            rect: [
              laid.rect[0] + px(laid.style["border-left-width"]),
              laid.rect[1] + px(laid.style["border-top-width"]),
              laid.rect[2] -
                px(laid.style["border-left-width"]) -
                px(laid.style["border-right-width"]),
              laid.rect[3] -
                px(laid.style["border-top-width"]) -
                px(laid.style["border-bottom-width"]),
            ],
            radii: radiiOf(laid.style, laid.rect).map(r =>
              Math.max(0, r - px(laid.style["border-top-width"])),
            ),
            m,
          }
        : clip;
    if (node.attrs.src === NOWHERE) return;
    if (node.tag === "img" && !hidden) {
      const made = pictureIn(
        env,
        node.attrs.src!,
        [frame[0], frame[1], frame[2], frame[3]],
        radiiOf(laid.style, laid.rect),
        {
          size: laid.style["object-fit"]!,
          spot: laid.style["object-position"]!,
          natural: node.natural,
          opacity,
          alt: node.attrs.alt ?? "",
        },
        clip,
        m,
        HALF * pose.scale,
      );
      if (typeof made === "string") {
        if (made && node.natural?.[0]) ask(node, "whole", made);
        else if (made) env.say(`${made}：${node.attrs.src ?? ""}`);
      } else
        parts.push({
          node,
          role: "picture",
          order: laid.order,
          block: made.block,
          ...placed(m, pose, made.rect),
          region: regionOf(m, made.rect),
          scale: pose.scale,
          lines: [],
          notes: [],
          drawn: null,
          ramp: null,
          pseudo: null,
          web: null,
        });
      return;
    }
    if (node.drawing) {
      drawing(node, m, pose, opacity, fate?.way);
    } else if (node.tag === "table" && fate?.way !== "cells" && !apartIn(node).length) {
      const table = tablePart(
        env,
        node,
        passages,
        m,
        pose,
        opacityOf,
        kid => !kid.laid || !solid(kid.laid),
      );
      if (table) {
        parts.push(table);
        for (const p of passages) if (inside(p.node, node)) taken.add(p);
        return;
      }
    }
    if (!hidden) words(node, null, m, pose);
    node.kids.forEach(kid => visit(kid, inner));
    if (fate?.way !== "shell")
      for (const p of node.pseudos) if (p.kind === "after") pseudoOf(node, p, clip);
  };

  const plainGround = (laid: Laid) =>
    laid.style["background-image"] === "none" && laid.style["box-shadow"] === "none";

  const pseudoOf = (node: Node, pseudo: Pseudo, clip: Clip): void => {
    if (pseudo.style.visibility === "hidden") return;
    const pose = poseIn(pseudo.m),
      opacity = opacityOf(node) * Number(pseudo.style.opacity || 1);
    if (opacity <= 0.004) return;
    if (!pose) return void ask(node, "shell", "倾斜、翻转或拉歪了");
    if (solid(pseudo))
      add(groundOf(env, node, pseudo, pseudo, pseudo.m!, pose, opacity, clip), node);
    if (pseudo.style.content!.startsWith("url(")) ask(node, "shell", "用样式放的图");
    words(node, pseudo, pseudo.m!, pose);
  };

  const drawing = (
    node: Node,
    m: Matrix,
    pose: Pose,
    opacity: number,
    way: Way | undefined,
  ): void => {
    const drawn = node.drawing!;
    let why = way === "picture" ? "" : drawable(drawn) ? "" : "图形太多或写法特别";
    if (way !== "picture" && !why) {
      const made = drawn.parts.map((part, k) =>
        drawnPart(
          env,
          node,
          seen.nodes[part.q]!,
          part,
          m,
          pose,
          opacity,
          node.laid!.order + k / 1000,
        ),
      );
      why = made.find((one): one is string => typeof one === "string" && !!one) ?? "";
      if (!why)
        return void parts.push(...made.filter((one): one is Part => typeof one !== "string"));
    }
    const within = [...seen.motions.map(x => x.q), ...seen.hovers.map(x => x.subject)].some(
      q => q !== node.q && inside(seen.nodes[q]!, node),
    );
    if (within || !drawn.file || apartIn(node).length)
      return void ask(node, "whole", why || "动的图形");
    const [x, y, w, h] = contentOf(node.laid!);
    parts.push({
      node,
      role: "drawing",
      order: node.laid!.order,
      block: {
        image: env.keepText(`${keyOf(node)}.svg`, drawn.file),
        ...(opacity < 0.999 ? { opacity } : {}),
      },
      ...placed(m, pose, [x, y, w, h]),
      region: regionOf(m, [x, y, w, h]),
      scale: pose.scale,
      lines: [],
      notes: [],
      drawn: null,
      ramp: null,
      pseudo: null,
      web: null,
    });
  };

  const frame: Clip = { rect: SLIDE, radii: [0, 0, 0, 0], m: IDENTITY },
    [slide] = seen.nodes,
    number = slide!.kids.find(kid => kid.cls.includes("pgno"));
  visit(slide!, frame);
  if (number && fates.get(keyOf(slide!))?.way === "whole") visit(number, frame);
  for (const [k, part] of parts.entries())
    if (part.node === number && part.role === "text") parts[k] = numbered(part);
  for (const q of seen.touched) {
    const node = seen.nodes[q]!;
    if (!parts.some(p => p.web && holding(p, node)))
      ask(sharedTop(seen, seen.touched), "whole", "页面自己的脚本在动它");
  }
  const onPage = parts.filter(p => p.web || meets(p.region, SLIDE));
  return { parts: mergedLists(sorted(onPage), fates), asks, passages };
}

export function sharedTop(seen: Seen, numbers: readonly number[]): Node {
  let top = seen.nodes[numbers[0]!]!;
  while (top.parent && !numbers.every(q => inside(seen.nodes[q]!, top))) top = top.parent;
  while (!top.laid && top.parent) top = top.parent;
  return top;
}

const NUMBER_ROOM = 80;

function numbered(part: Part): Part {
  const [para] = part.block.tbox as Raw[],
    [run] = para!.runs as Raw[],
    { text: _, ...rest } = run!,
    [x, y, w, h] = part.box,
    right = x + w / 2 > SLIDE[2] / 2;
  return {
    ...part,
    box: right ? [x + w - NUMBER_ROOM, y, NUMBER_ROOM, h] : [x, y, NUMBER_ROOM, h],
    block: {
      ...part.block,
      tbox: [
        {
          ...para!,
          runs: [{ field: "page", ...rest }],
          alignment: right ? "right" : "left",
        },
      ],
    },
  };
}

const sorted = (parts: readonly Part[]): Part[] =>
  parts
    .map((part, k) => ({ part, k }))
    .toSorted((a, b) => a.part.order - b.part.order || a.k - b.k)
    .map(({ part }) => part);

const bare = (style: Style): Style => ({
  ...style,
  ...Object.fromEntries(
    ["top", "right", "bottom", "left"].map(side => [`border-${side}-style`, "none"]),
  ),
});

function mergedLists(parts: Part[], fates: Fates): Part[] {
  const isItem = (part: Part) =>
    part.role === "text" &&
    part.node.tag === "li" &&
    !part.pseudo &&
    !part.turn &&
    Array.isArray(part.block.tbox) &&
    !!(part.block.tbox[0] as Raw).list &&
    parts.filter(p => inside(p.node, part.node)).length === 1 &&
    !["spread", "whole"].includes(fates.get(keyOf(part.node.parent!))?.way ?? "");
  const out: Part[] = [];
  for (const part of parts) {
    const last = out.at(-1);
    if (
      !last ||
      !isItem(part) ||
      last.role !== "text" ||
      last.node !== part.node.parent ||
      stepOf(last) !== stepOf(part) ||
      Math.abs(last.box[0] - part.box[0]) > 0.6
    ) {
      out.push(
        isItem(part) ? { ...part, node: part.node.parent!, block: { ...part.block } } : part,
      );
      continue;
    }
    const end = last.box[1] + last.box[3],
      paras = [...(last.block.tbox as Raw[])],
      gap = (part.box[1] - end) * HALF;
    paras[paras.length - 1] = { ...paras.at(-1)!, space_after: Math.round(gap * 1000) / 1000 };
    const { word_wrap: _, ...block } = last.block;
    out[out.length - 1] = {
      ...last,
      block: { ...block, tbox: [...paras, ...(part.block.tbox as Raw[])] },
      box: [
        last.box[0],
        last.box[1],
        Math.max(last.box[2], part.box[2]),
        part.box[1] + part.box[3] - last.box[1],
      ],
      region: union([last.region, part.region]),
      lines: [...last.lines, ...part.lines],
      notes: [...last.notes, ...part.notes],
    };
  }
  return out.map(part => {
    if (part.role !== "text" || !/^[uo]l$/.test(part.node.tag)) return part;
    const paras = part.block.tbox as Raw[],
      marks = paras.map(p => /^ul, (\d+)\.$/.exec(p.list as string)?.[1]);
    return marks.every((n, k) => n === String(k + 1))
      ? { ...part, block: { ...part.block, tbox: paras.map(p => ({ ...p, list: "ol" })) } }
      : part;
  });
}

function chartParts(env: Env, node: Node, m: Matrix, pose: Pose, frame: Rect): Part[] {
  const look = node.chart!,
    spec = JSON.parse(node.attrs["data-chart"]!) as Raw,
    hex = (text: string) => hexOf(colorIn(text)!),
    writer = new Writer("", env.lang, env.say, env.names as never);
  const { ea } = env.fontOf(node, { "font-family": look.family });
  const { chart: made, chart_engine: engine } = writer.chart(
    {
      type: "chart",
      box: { x: 0, y: 0, w: 1, h: 1 },
      spec: spec as never,
      font: ea,
      valueSize: look.value * pose.scale,
      labelSize: look.label * pose.scale,
      color: hex(look.color),
      colors: look.colors.map(hex),
      mute: hex(look.mute),
      gap: look.gap,
      axis: hex(look.axis),
    },
    [0, 0],
  ) as Raw;
  const chart = made as Raw;
  if (spec.type === "bar") Object.assign(chart, sideways(chart));
  if (spec.stacked) {
    chart.stacked = true;
    for (const one of chart.series as Raw[])
      if (one.labels) (one.labels as Raw).position = "center";
  }
  return [
    {
      node,
      role: "chart",
      order: node.laid!.order,
      block: { chart, chart_engine: engine as Json },
      ...placed(m, pose, frame),
      region: regionOf(m, node.laid!.rect),
      scale: pose.scale,
      lines: [],
      notes: [],
      drawn: null,
      ramp: null,
      pseudo: null,
      web: null,
    },
  ];
}

function sideways(chart: Raw): Raw {
  const data = chart.data as Raw,
    [head, ...rows] = data.table as Raw[],
    last = rows.length - 1;
  return {
    horizontal: true,
    data: { ...data, table: [head!, ...rows.toReversed()] },
    series: (chart.series as Raw[]).map(one => ({
      ...one,
      ...(one.labels ? { labels: { ...(one.labels as Raw), position: "outside" } } : {}),
      ...(Array.isArray(one.points)
        ? {
            points: (one.points as Raw[]).map(p => ({ ...p, index: last - (p.index as number) })),
          }
        : {}),
    })),
  };
}
