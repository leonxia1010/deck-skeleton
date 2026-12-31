import type { Raw } from "../deck.ts";
import { colorIn, splitTop } from "./color.ts";
import { droppedAs, shadowsIn } from "./ground.ts";
import type { Rest } from "./inpage.ts";
import { type Matrix, at, IDENTITY, poseOf, times } from "./matrix.ts";
import { lengthOf, type Move, moveOf } from "./moves.ts";
import { contentOf, type Part, px, type RunNote, three } from "./parts.ts";
import type { Laid, Node, Pseudo, Rect, Seen } from "./seen.ts";
import { inside } from "./text.ts";

export type Decls = Readonly<Record<string, string>>;
export type Put = { part: Part | null; sub: string; props: Decls; still?: Decls; over?: true };
export type Mover = {
  seen: Seen;
  node: Node;
  pseudo: Pseudo | null;
  parts: readonly Part[];
  within: readonly string[] | null;
  box: Rect;
  rest: Rest;
  below: boolean;
};
type Carrier = {
  props: readonly string[];
  carry: (mover: Mover, state: Decls) => Put[] | string;
};

const SHAPE = " svg.g>:not(defs)",
  FAINT = 0.999;

const laidOf = ({ node, pseudo }: Mover): Laid | null => pseudo ?? node.laid;

const groundIn = ({ node, pseudo, parts }: Mover): Part | undefined =>
  parts.find(p => p.role === "ground" && p.node === node && p.pseudo === pseudo);

const drawnIn = ({ node, parts }: Mover): Part | undefined =>
  parts.find(p => p.drawn?.node === node);

function frameOf({ node, pseudo, rest: { inner } }: Mover): { m: Matrix; box: Rect } | null {
  if (inner) {
    let svg = node;
    while (svg.parent && !svg.m) svg = svg.parent;
    return { m: times(svg.m ?? IDENTITY, inner.m as unknown as Matrix), box: inner.box };
  }
  const m = pseudo ? node.m : (node.parent?.m ?? IDENTITY),
    laid = pseudo ?? node.laid;
  return m && laid && { m, box: laid.rect };
}

function shifted(mover: Mover, state: Decls): Put[] | string {
  const frame = frameOf(mover);
  if (!frame) return "倾斜的容器里的动效";
  const pose = poseOf(frame.m),
    stands = moveOf(mover.rest.style, frame.box),
    goes = moveOf({ ...mover.rest.style, ...pickedMoves(state) }, frame.box);
  if (!pose || pose.mirrored) return "倾斜的容器里的动效";
  if (!stands || !goes) return "倾斜、翻面或立体的变形";
  if (!stands.sx || !stands.sy) return "停下来看不见的东西";
  const by: Move = {
      x: (goes.x - stands.x) * pose.scale,
      y: (goes.y - stands.y) * pose.scale,
      turn: goes.turn - stands.turn,
      sx: goes.sx / stands.sx,
      sy: goes.sy / stands.sy,
    },
    uneven = Math.abs(by.sx - by.sy) > 1e-4;
  if (Math.abs(pose.turn) > 0.01) {
    if (by.turn || by.sx !== 1 || by.sy !== 1) return "倾斜的容器里的动效";
    const turn = (pose.turn * Math.PI) / 180,
      { x, y } = by;
    by.x = x * Math.cos(turn) - y * Math.sin(turn);
    by.y = x * Math.sin(turn) + y * Math.cos(turn);
  }
  if (mover.within) {
    if (by.turn || by.sx !== 1 || by.sy !== 1) return "一行里几个字的转动或缩放";
    return inline(mover, { translate: `${three(by.x)}px ${three(by.y)}px` }, "inline-block");
  }
  if (uneven && (Math.abs(goes.turn) > 0.01 || Math.abs(stands.turn) > 0.01))
    return "边转边拉长的变形";
  const [ox, oy] = at(
    frame.m,
    frame.box[0] + mover.rest.origin[0] + stands.x,
    frame.box[1] + mover.rest.origin[1] + stands.y,
  );
  return [
    {
      part: null,
      sub: "",
      props: {
        translate: `${three(by.x)}px ${three(by.y)}px`,
        rotate: `${three(by.turn)}deg`,
        scale: `${three(by.sx)} ${three(by.sy)}`,
      },
      still: { "transform-origin": `${three(ox - mover.box[0])}px ${three(oy - mover.box[1])}px` },
    },
  ];
}

const pickedMoves = (state: Decls): Decls =>
  Object.fromEntries(Object.entries(state).filter(([name]) => MOVING.includes(name)));

const MOVING = ["transform", "translate", "rotate", "scale"];

const inline = ({ within, parts }: Mover, props: Decls, display?: string): Put[] =>
  within!.map(spot => ({
    part: parts[0]!,
    sub: ` [data-r="${spot}"]`,
    props,
    ...(display ? { still: { display } } : {}),
  }));

function faded(mover: Mover, { opacity }: Decls): Put[] | string {
  const { rest, parts } = mover;
  const stands = Number(rest.style.opacity ?? 1);
  if (!stands) return "停下来看不见的东西";
  const whole = { part: null, sub: "", props: { opacity: opacity! } };
  if (mover.below) whole.props = { opacity: String(three(Number(opacity) / stands)) };
  if (stands > FAINT || mover.below) return mover.within ? inline(mover, whole.props) : [whole];
  if (mover.within) return "一行里平时半透明的几个字";
  const full = (color: string, ink: string | undefined): string | null => {
    const read = colorIn(color),
      alpha = parseInt(/#([0-9A-F]{2})\w+$/.exec(ink ?? "")?.[1] ?? "FF", 16) / 255;
    return read && `rgba(${read.slice(0, 3).join(",")},${three(Math.min(1, alpha / stands))})`;
  };
  const out: Put[] = [{ ...whole, still: { opacity: String(three(stands)) } }];
  for (const part of parts) {
    const { style } = part.pseudo ?? part.node.laid!;
    if (part.role === "text" && part.notes.length && part.notes.every(n => !n.ramp)) {
      const spots = spotsOf(part);
      for (const [k, { color }] of part.notes.entries())
        out.push({
          part,
          sub: ` [data-r="${spots[k]}"]`,
          props: {},
          still: { color: `${full(color, inkIn(part, k))}!important` },
        });
    } else if (part.role === "ground" && !part.ramp && !part.block.shadow)
      out.push({
        part,
        sub: SHAPE,
        props: {},
        still: {
          ...(part.block.fill === "none"
            ? {}
            : { fill: full(style!["background-color"]!, part.block.fill as string)! }),
          ...(part.block.stroke
            ? { stroke: full(style!["border-top-color"]!, part.block.stroke as string)! }
            : {}),
        },
      });
    else return "平时半透明的图形和图片";
  }
  return out;
}

function inkIn(part: Part, k: number): string | undefined {
  const [para, run] = spotsOf(part)[k]!.split(":").map(Number),
    st = ((part.block.tbox as Raw[])[para!]!.runs as Raw[])[run!]!.st as string;
  return st.split(", ").find(token => token.startsWith("#"));
}

function filtered(mover: Mover, { filter }: Decls): Put[] | string {
  if (mover.within) return inline(mover, { filter: filter! }, "inline-block");
  const laid = laidOf(mover);
  if (!mover.pseudo && laid && droppedAs(laid)) {
    const dropped = droppedAs({ style: { ...laid.style, filter: filter! } });
    return filter === "none" || dropped
      ? cast(mover, { "box-shadow": dropped ?? "none" })
      : "换成别的滤镜";
  }
  const pose = poseOf(frameOf(mover)?.m ?? IDENTITY);
  if (!pose || Math.abs(pose.scale - 1) > 1e-3) return "缩放过的容器里的滤镜";
  return [{ part: null, sub: "", props: { filter: filter! } }];
}

function cast(mover: Mover, state: Decls): Put[] | string {
  const ground = groundIn(mover);
  if (!ground) return "没有底色的块上的阴影";
  const all = shadowsIn(state["box-shadow"]);
  if (all.some(s => s.inset || s.spread)) return "往里或撑大的阴影";
  const k = ground.scale,
    said = all
      .map(
        s =>
          `drop-shadow(${three(s.x * k)}px ${three(s.y * k)}px ${three((s.blur * k) / 2)}px ${s.color})`,
      )
      .join(" ");
  return [{ part: ground, sub: " svg.g", props: { filter: said || "none" }, over: true }];
}

function runsOf(mover: Mover): Part[] {
  return mover.parts.filter(p => p.role === "text" && p.notes.length);
}

export function spotsOf(part: Part): string[] {
  return ((part.block.tbox ?? []) as Raw[]).flatMap((para, k) =>
    (para.runs as Raw[]).map((_, j) => `${k}:${j}`),
  );
}

const owns = ({ node, pseudo }: Mover, note: RunNote): boolean =>
  pseudo ? note.pseudo === pseudo : inside(note.node, node);

function inked(mover: Mover, state: Decls): Put[] {
  return runsOf(mover).flatMap(part => {
    const spots = spotsOf(part);
    return part.notes.flatMap((note, k): Put[] =>
      owns(mover, note) && note.color === mover.rest.style.color && !note.ramp && spots[k]
        ? [{ part, sub: ` [data-r="${spots[k]}"]`, props: { color: state.color! }, over: true }]
        : [],
    );
  });
}

function filled(mover: Mover, state: Decls): Put[] | string {
  const ground = groundIn(mover);
  if (!ground) return "平时没有底色的块";
  if (ground.ramp) return "渐变底换纯色";
  return [{ part: ground, sub: SHAPE, props: { fill: state["background-color"]! } }];
}

function edged(mover: Mover, state: Decls): Put[] | string {
  const ground = groundIn(mover),
    colors = new Set(Object.values(state));
  if (!ground?.block.stroke) return "单独一边的边线";
  if (colors.size > 1 || Object.keys(state).length < 4) return "几条边颜色不一样的边线";
  return [{ part: ground, sub: SHAPE, props: { stroke: [...colors][0]! } }];
}

function drawnAs(mover: Mover, state: Decls): Put[] | string {
  const part = drawnIn(mover);
  return part ? [{ part, sub: SHAPE, props: state }] : "一组图形一起换颜色";
}

function dashed(mover: Mover, state: Decls): Put[] | string {
  const part = drawnIn(mover);
  if (!part) return "这种描边";
  const { unit } = part.drawn!,
    scaled = (text: string) =>
      text === "none"
        ? "none"
        : text
            .split(/[\s,]+/)
            .map(v => `${three(parseFloat(v) * unit)}px`)
            .join(" "),
    { "stroke-dasharray": dash, "stroke-dashoffset": offset } = state,
    stands = mover.rest.style["stroke-dasharray"]!;
  return [
    {
      part,
      sub: SHAPE,
      props: {
        ...(dash === undefined ? {} : { "stroke-dasharray": scaled(dash) }),
        ...(offset === undefined ? {} : { "stroke-dashoffset": scaled(offset) }),
      },
      ...(dash === undefined ? { still: { "stroke-dasharray": scaled(stands) } } : {}),
    },
  ];
}

const cornersOf = ({ style }: Laid, k: number): string =>
  ["top-left", "top-right", "bottom-right", "bottom-left"]
    .map(corner => `${three(px(style[`border-${corner}-radius`]) * k)}px`)
    .join(" ");

const sized = (size: string, [, , w, h]: Rect): [number, number] | null => {
  if (size === "auto" || size === "auto auto") return [w, h];
  const [a, b = "auto"] = size.split(" "),
    one = (text: string, whole: number) => (text === "auto" ? whole : lengthOf(text, whole)),
    [x, y] = [one(a!, w), one(b, h)];
  return x === null || y === null ? null : [x, y];
};

function slid(mover: Mover, state: Decls): Put[] | string {
  const laid = laidOf(mover),
    ground = groundIn(mover);
  if (!laid) return "这种背景";
  const place = (
    part: Part,
    sub: string,
    css: string,
    size: string,
    over: boolean,
  ): Put[] | null => {
    const spread = sized(size, laid.rect);
    if (!spread || splitTop(laid.style["background-image"]!).length > 1 || part.turn) return null;
    const k = part.scale,
      line = over ? part.lines[0] : undefined,
      [x, y] = line ? [line.x, line.y] : [part.box[0], part.box[1]],
      m = mover.pseudo?.m ?? mover.node.m ?? IDENTITY,
      [ox, oy] = at(m, laid.rect[0], laid.rect[1]),
      across = lengthOf(state["background-position-x"] ?? "0%", laid.rect[2] - spread[0]),
      down = lengthOf(state["background-position-y"] ?? "0%", laid.rect[3] - spread[1]);
    if (across === null || down === null) return null;
    const flag = over ? "!important" : "";
    return [
      {
        part,
        sub,
        props: {
          "background-position": `${three(across * k + ox - x)}px ${three(down * k + oy - y)}px`,
        },
        still: {
          "background-image": `${css}${flag}`,
          "background-size": `${three(spread[0] * k)}px ${three(spread[1] * k)}px${flag}`,
          ...(over
            ? {}
            : {
                "border-radius": cornersOf(laid, k),
              }),
        },
      },
    ];
  };
  if (ground?.ramp) {
    if (ground.block.stroke) return "带边线的渐变底";
    const { css, size } = ground.ramp,
      made = place(ground, "", css, size, false);
    return made
      ? [...made, { part: ground, sub: " svg.g", props: {}, still: { visibility: "hidden" } }]
      : "几层背景叠着动";
  }
  const out: Put[] = [];
  for (const part of runsOf(mover)) {
    const own = part.notes.flatMap((note, k) => (note.ramp?.node === mover.node ? [k] : []));
    if (!own.length) continue;
    const { css, size } = part.notes[own[0]!]!.ramp!,
      made =
        part.lines.length === 1 && part.notes.length === 1
          ? place(part, ` [data-r="${spotsOf(part)[0]}"]`, css, size, true)
          : null;
    if (!made) return "分成几段或几行的渐变字";
    out.push(...made);
  }
  return out.length ? out : "这种背景";
}

function inset(
  mover: Mover,
  sides: readonly [t: number, r: number, b: number, l: number],
): Put[] | string {
  if (mover.within) return "一行里几个字的裁切";
  const laid = laidOf(mover),
    m = mover.pseudo?.m ?? mover.node.m,
    pose = m && poseOf(m);
  if (!laid || !pose || pose.mirrored || Math.abs(pose.turn) > 0.01) return "倾斜的块上的裁切";
  const k = pose.scale,
    [x, y] = at(m, laid.rect[0], laid.rect[1]),
    [bx, by, bw, bh] = mover.box,
    [top, right, bottom, left] = sides;
  const cut = [
    y + top * k - by,
    bx + bw - (x + (laid.rect[2] - right) * k),
    by + bh - (y + (laid.rect[3] - bottom) * k),
    x + left * k - bx,
  ];
  return [
    {
      part: null,
      sub: "",
      props: { "clip-path": `inset(${cut.map(v => `${three(v)}px`).join(" ")})` },
    },
  ];
}

const OPEN = 4000;

function opened(mover: Mover, state: Decls): Put[] | string {
  const laid = laidOf(mover),
    { parent } = mover.node;
  if (!laid || mover.rest.style["overflow-x"] === "visible") return "会挤动旁边东西的宽度";
  const room = parent?.laid ? contentOf(parent.laid)[2] : 0,
    wide = lengthOf(state["max-width"]!, room);
  if (wide === null) return "没有写宽度的一头";
  return inset(mover, [0, laid.rect[2] - wide, 0, 0]);
}

function wiped(mover: Mover, state: Decls): Put[] | string {
  const laid = laidOf(mover),
    said = state["clip-path"]!;
  if (!laid) return "这种裁切";
  if (said === "none") return inset(mover, [-OPEN, -OPEN, -OPEN, -OPEN]);
  const sides = /^inset\(([^()]*)\)$/.exec(said)?.[1]?.split(" ") ?? [];
  if (!sides.length || sides.includes("round")) return "圆的、多边形的裁切";
  const [t, r = t, b = t, l = r] = sides,
    [, , w, h] = laid.rect,
    all = [lengthOf(t!, h), lengthOf(r!, w), lengthOf(b!, h), lengthOf(l!, w)];
  return all.includes(null)
    ? "这种裁切"
    : inset(mover, all as unknown as [number, number, number, number]);
}

function lit(mover: Mover, state: Decls): Put[] | string {
  const all = shadowsIn(state["box-shadow"]);
  if (mover.below && !groundIn(mover) && all.every(s => colorIn(s.color)?.[3] === 0))
    return [{ part: null, sub: "", props: { "box-shadow": "none" } }];
  if (!mover.below || !all.some(s => s.spread > 0 && !s.inset)) return cast(mover, state);
  const laid = laidOf(mover);
  if (mover.within || !laid) return "字上撑大的阴影";
  const k = mover.box[2] / laid.rect[2];
  return [
    {
      part: null,
      sub: "",
      props: {
        "box-shadow": all
          .filter(s => s.spread > 0 && !s.inset)
          .map(
            s =>
              `${[s.x, s.y, s.blur, s.spread].map(v => `${three(v * k)}px`).join(" ")} ${s.color}`,
          )
          .join(","),
      },
      still: { "border-radius": cornersOf(laid, k) },
    },
  ];
}

const hides = (mover: Mover, state: Decls): Put[] | string =>
  !mover.below
    ? "visibility"
    : mover.within
      ? inline(mover, state)
      : [{ part: null, sub: "", props: state }];

const raised = (_: Mover, state: Decls): Put[] => [{ part: null, sub: "", props: state }];

const underlined = (mover: Mover, state: Decls): Put[] =>
  runsOf(mover).flatMap(part =>
    spotsOf(part).flatMap((spot, k): Put[] =>
      owns(mover, part.notes[k]!)
        ? [{ part, sub: ` [data-r="${spot}"]`, props: state, over: true }]
        : [],
    ),
  );

export const CARRIERS: readonly Carrier[] = [
  { props: MOVING, carry: shifted },
  { props: ["opacity"], carry: faded },
  { props: ["filter"], carry: filtered },
  { props: ["box-shadow"], carry: lit },
  { props: ["visibility"], carry: hides },
  { props: ["color"], carry: inked },
  { props: ["text-decoration-line"], carry: underlined },
  { props: ["background-color"], carry: filled },
  { props: ["top", "right", "bottom", "left"].map(side => `border-${side}-color`), carry: edged },
  { props: ["background-position-x", "background-position-y"], carry: slid },
  { props: ["stroke-dashoffset", "stroke-dasharray"], carry: dashed },
  { props: ["fill", "stroke"], carry: drawnAs },
  { props: ["max-width"], carry: opened },
  { props: ["clip-path"], carry: wiped },
  { props: ["z-index"], carry: raised },
];

const IDLE =
  /^(cursor|will-change|pointer-events|user-select|outline.*|transition.*|text-decoration-(color|style|thickness)|perspective.*|transform-style|backface-visibility)$/;

export const FAMILIES: readonly (readonly string[])[] = CARRIERS.map(c => c.props);
export const carriable = (name: string): boolean => FAMILIES.some(all => all.includes(name));
export const idle = (name: string): boolean => IDLE.test(name);

export function carried(mover: Mover, state: Decls): Put[] | string {
  const out: Put[] = [];
  const names = Object.keys(state).filter(name => !IDLE.test(name)),
    strange = names.find(name => !CARRIERS.some(c => c.props.includes(name)));
  if (strange) return strange;
  for (const { props, carry } of CARRIERS) {
    const own = names.filter(name => props.includes(name));
    if (!own.length) continue;
    const made = carry(mover, Object.fromEntries(own.map(name => [name, state[name]!])));
    if (typeof made === "string") return made;
    out.push(...made);
  }
  return out;
}
