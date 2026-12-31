import type { Raw } from "../deck.ts";
import { colorIn, inkOf, rampIn, rampTo, splitTop } from "./color.ts";
import { NOWHERE } from "./keep.ts";
import type { Matrix, Pose } from "./matrix.ts";
import { type Env, HALF, type Part, placed, px, regionOf, three } from "./parts.ts";
import type { Laid, Node, Pseudo, Rect, Style } from "./seen.ts";

export type Clip = { rect: Rect; radii: readonly number[]; m: Matrix } | null;
type Shadow = { x: number; y: number; blur: number; spread: number; color: string; inset: boolean };
type Made = Pick<Part, "block" | "ramp"> & { role: Part["role"]; rect: Rect; out: number };

const SIDES = ["top", "right", "bottom", "left"] as const,
  CORNERS = ["top-left", "top-right", "bottom-right", "bottom-left"] as const,
  FORGE_CORNERS = ["lt", "rt", "rb", "lb"] as const,
  DASHES: Readonly<Record<string, string>> = { dashed: "dashed", dotted: "dotted" };

export const radiiOf = (style: Style, [, , w, h]: Rect): number[] => {
  const given = CORNERS.map(name => {
      const first = splitTop(style[`border-${name}-radius`] ?? "0px", " ")[0]!;
      return first.endsWith("%") ? (parseFloat(first) / 100) * Math.min(w, h) : px(first);
    }),
    most = Math.max(given[0]! + given[1]!, given[2]! + given[3]!) / w || 0,
    tall = Math.max(given[0]! + given[3]!, given[1]! + given[2]!) / h || 0,
    over = Math.max(1, most, tall);
  return given.map(v => v / over);
};

export function windowOf({ rect: [x, y, w, h], style }: Laid): {
  rect: Rect;
  radii: number[];
} {
  const [top, right, bottom, left] = SIDES.map(side => px(style[`border-${side}-width`])) as [
    number,
    number,
    number,
    number,
  ];
  return {
    rect: [x + left, y + top, w - left - right, h - top - bottom],
    radii: radiiOf(style, [x, y, w, h]).map(r => Math.max(0, r - top)),
  };
}

const DROPPED = /^drop-shadow\(((?:rgba?|color)\([^)]*\)) (\S+) (\S+) ([\d.]+)px\)$/;

export function droppedAs({ style }: Pick<Laid, "style">): string | null {
  const [, color, x, y, blur] = DROPPED.exec(style.filter ?? "") ?? [];
  return color && style["box-shadow"] === "none" && colorIn(style["background-color"]!)?.[3] === 1
    ? `${color} ${x} ${y} ${Number(blur) * 2}px 0px`
    : null;
}

export function withShadow(laid: Laid): Laid {
  const cast = droppedAs(laid);
  return cast === null
    ? laid
    : { ...laid, style: { ...laid.style, filter: "none", "box-shadow": cast } };
}

export function shadowsIn(text: string | undefined): Shadow[] {
  return !text || text === "none"
    ? []
    : splitTop(text).map(one => {
        const words = splitTop(one, " "),
          color = words.find(word => colorIn(word)) ?? "rgb(0, 0, 0)",
          [x = 0, y = 0, blur = 0, spread = 0] = words.filter(w => /^-?[\d.]+px$/.test(w)).map(px);
        return { x, y, blur, spread, color, inset: words.includes("inset") };
      });
}

function rounded(radii: readonly number[], u: number): Raw {
  const most = Math.max(...radii);
  if (most < 0.3) return {};
  const on = FORGE_CORNERS.filter((_, k) => radii[k]! > 0.3);
  return { corner_radius: three(most * u), ...(on.length < 4 ? { rcorners: on } : {}) };
}

const cut = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  return [x, y, Math.min(a[0] + a[2], b[0] + b[2]) - x, Math.min(a[1] + a[3], b[1] + b[3]) - y];
};
const same = (a: number, b: number) => Math.abs(a - b) < 1;

function clippedTo(rect: Rect, radii: readonly number[], clip: Clip, m: Matrix): [Rect, number[]] {
  if (!clip || clip.m !== m) return [rect, [...radii]];
  const inside = cut(rect, clip.rect),
    [x, y, w, h] = inside,
    [a, b, c, d] = clip.rect,
    touches = [
      same(x, a) && same(y, b),
      same(x + w, a + c) && same(y, b),
      same(x + w, a + c) && same(y + h, b + d),
      same(x, a) && same(y + h, b + d),
    ],
    kept = [
      same(x, rect[0]) && same(y, rect[1]),
      same(x + w, rect[0] + rect[2]) && same(y, rect[1]),
      same(x + w, rect[0] + rect[2]) && same(y + h, rect[1] + rect[3]),
      same(x, rect[0]) && same(y + h, rect[1] + rect[3]),
    ];
  return [
    inside,
    touches.map((on, k) => Math.max(on ? clip.radii[k]! : 0, kept[k] ? radii[k]! : 0)),
  ];
}

function pictureBox(
  size: string,
  spot: string,
  [w, h]: readonly [number, number],
  natural: readonly [number, number],
): [number, number, number, number] {
  let [iw, ih] = natural;
  const words = size.split(" ");
  if (size === "cover" || size === "contain" || size === "scale-down") {
    const k = (size === "cover" ? Math.max : Math.min)(w / iw, h / ih),
      fit = size === "scale-down" ? Math.min(1, k) : k;
    [iw, ih] = [iw * fit, ih * fit];
  } else if (size === "fill") [iw, ih] = [w, h];
  else if (words[0] !== "auto" && size !== "none") {
    const across = words[0]!.endsWith("%") ? (parseFloat(words[0]!) / 100) * w : px(words[0]),
      down =
        !words[1] || words[1] === "auto"
          ? (across * ih) / iw
          : words[1].endsWith("%")
            ? (parseFloat(words[1]) / 100) * h
            : px(words[1]);
    [iw, ih] = [across, down];
  } else if (words[1] && words[1] !== "auto") {
    const down = words[1].endsWith("%") ? (parseFloat(words[1]) / 100) * h : px(words[1]);
    [iw, ih] = [(down * iw) / ih, down];
  }
  const [sx = "0%", sy = "0%"] = spot.split(" "),
    one = (text: string, room: number) =>
      text.endsWith("%") ? (parseFloat(text) / 100) * room : px(text);
  return [one(sx, w - iw), one(sy, h - ih), iw, ih];
}

export function pictureIn(
  env: Env,
  src: string,
  frame: Rect,
  radii: readonly number[],
  how: {
    size: string;
    spot: string;
    natural: readonly [number, number] | null;
    written?: string | null;
    opacity: number;
    alt: string;
  },
  clip: Clip,
  m: Matrix,
  u: number,
): Made | string {
  if (!how.natural || !how.natural[0]) return "图片读不出来";
  const image = env.keep(src);
  if (!image) return `图片找不到：${env.called(how.written ?? src)}`;
  const [dx, dy, w, h] = pictureBox(how.size, how.spot, [frame[2], frame[3]], how.natural),
    [shown, corners] = clippedTo(frame, radii, clip, m),
    drawn: Rect = [frame[0] + dx, frame[1] + dy, w, h],
    seen = cut(shown, drawn),
    whole =
      same(seen[0], drawn[0]) && same(seen[1], drawn[1]) && same(seen[2], w) && same(seen[3], h),
    round = Math.max(...corners) > 0.3,
    window = round ? shown : seen;
  if (window[2] <= 0 || window[3] <= 0) return "";
  const pt = (r: Rect) => [r[0] - window[0], r[1] - window[1], r[2], r[3]].map(v => three(v * u));
  const oval =
    round &&
    corners.every(c => Math.abs(c - Math.min(window[2], window[3]) / 2) < 1) &&
    Math.abs(window[2] - window[3]) < 1;
  return {
    role: "picture",
    rect: window,
    out: 0,
    ramp: null,
    block: {
      image,
      ...(how.alt ? { desc: how.alt } : {}),
      ...(how.opacity < 0.999 ? { opacity: three(how.opacity) } : {}),
      ...(whole && !round
        ? {}
        : {
            _inner: pt(drawn),
            clip: oval ? { circle: "" } : { rect: "", ...rounded(corners, u) },
          }),
    },
  };
}

function polygonIn(text: string, [, , w, h]: Rect, u: number): Raw | null {
  const made = /^(polygon|inset|circle|ellipse)\((.*)\)$/.exec(text);
  if (!made) return null;
  const by = (word: string, whole: number) =>
    word.endsWith("%") ? (parseFloat(word) / 100) * whole : px(word);
  if (made[1] !== "polygon") return null;
  const points = splitTop(made[2]!.replace(/^(nonzero|evenodd),/, "")).map(pair => {
    const [x, y] = splitTop(pair, " ");
    return [three(by(x!, w) * u), three(by(y!, h) * u)];
  });
  return { path: `M${points.map(p => p.join(",")).join(" L")} Z` };
}

const naturalOf = (env: Env, src: string): readonly [number, number] | null =>
  sizes.get(env)?.get(src) ?? null;
const sizes = new WeakMap<Env, Map<string, readonly [number, number]>>();
export const knowSize = (env: Env, src: string, size: readonly [number, number]): void =>
  void (sizes.get(env) ?? sizes.set(env, new Map()).get(env)!).set(src, size);

export function groundOf(
  env: Env,
  node: Node,
  laid: Laid,
  pseudo: Pseudo | null,
  m: Matrix,
  pose: Pose,
  opacity: number,
  clip: Clip,
): Part[] | string {
  const { rect, style } = laid,
    u = HALF * pose.scale,
    made: Made[] = [];
  const widths = SIDES.map(side =>
      ["none", "hidden"].includes(style[`border-${side}-style`]!)
        ? 0
        : px(style[`border-${side}-width`]),
    ),
    edges = SIDES.map(side => colorIn(style[`border-${side}-color`]!)),
    kinds = SIDES.map(side => style[`border-${side}-style`]!);
  const seenEdge = SIDES.map((_, k) => widths[k]! > 0 && (edges[k]?.[3] ?? 1) > 0),
    even =
      seenEdge.every(Boolean) &&
      new Set(widths).size === 1 &&
      new Set(kinds).size === 1 &&
      new Set(SIDES.map(side => style[`border-${side}-color`])).size === 1;
  if (seenEdge.some((on, k) => on && !edges[k])) return "边线的颜色读不懂";
  const back = colorIn(style["background-color"]!);
  if (!back) return "底色读不懂";
  const images = style["background-image"] === "none" ? [] : splitTop(style["background-image"]!),
    clips = splitTop(style["background-clip"] ?? "border-box"),
    sizesOf = splitTop(style["background-size"] ?? "auto"),
    spots = splitTop(style["background-position"] ?? "0% 0%"),
    repeats = splitTop(style["background-repeat"] ?? "repeat"),
    shadows = shadowsIn(style["box-shadow"]).filter(s => (colorIn(s.color)?.[3] ?? 1) > 0),
    radii = radiiOf(style, rect);
  const onText = clips.includes("text");
  const [frame, corners] = clippedTo(rect, radii, clip, m);
  if (frame[2] <= 0 || frame[3] <= 0) return [];
  const shape = !style["clip-path"]!.startsWith("polygon(")
    ? null
    : polygonIn(style["clip-path"]!, rect, u);
  const line = even ? widths[0]! : 0,
    middle: Rect = [frame[0] + line / 2, frame[1] + line / 2, frame[2] - line, frame[3] - line],
    curved = corners.map(r => Math.max(0, r - line / 2)),
    circle =
      !shape &&
      Math.abs(rect[2] - rect[3]) < 1 &&
      corners.every(r => Math.abs(r - rect[2] / 2) < 1.5) &&
      rect[2] > 2;
  const body = (fill: string, extra: Raw = {}): Raw => ({
    ...(shape ?? (circle ? { circle: "" } : { rect: "", ...rounded(curved, u) })),
    fill,
    ...extra,
  });
  const outer = shadows.filter(s => !s.inset),
    [cast] = outer,
    away = cast ? Math.hypot(cast.x, cast.y) : 0;
  const shadow: Raw = cast
      ? {
          shadow: {
            blur: three(cast.blur * u),
            dist: three(away * u),
            angle: three(((Math.atan2(cast.y, cast.x) * 180) / Math.PI + 360) % 360),
            color: inkOf(colorIn(cast.color)!, env.names, opacity),
          },
        }
      : {},
    out = cast ? away + cast.blur + Math.max(0, cast.spread) : 0;
  const stroke: Raw = even
    ? {
        stroke: inkOf(edges[0]!, env.names, opacity),
        line_width: three(line * u),
        ...(DASHES[kinds[0]!] ? { dash: DASHES[kinds[0]!]! } : {}),
      }
    : {};
  const layers = images.map((css, k) => ({
    css,
    clip: clips[k % clips.length]!,
    size: sizesOf[k % sizesOf.length]!,
    spot: spots[k % spots.length]!,
    repeat: repeats[k % repeats.length]!,
  }));
  const fills: { fill: string; ramp: Part["ramp"] }[] = [];
  const pictures: Made[] = [];
  if (back[3] > 0 && !(onText && clips.at(-1) === "text"))
    fills.push({ fill: inkOf(back, env.names, opacity), ramp: null });
  for (const layer of layers.toReversed()) {
    if (layer.clip === "text") continue;
    const inner: Rect = [
      rect[0] + widths[3]!,
      rect[1] + widths[0]!,
      rect[2] - widths[1]! - widths[3]!,
      rect[3] - widths[0]! - widths[2]!,
    ];
    if (layer.css.startsWith("url(")) {
      const src = layer.css.slice(4, -1).replace(/^["']|["']$/g, "");
      if (src === NOWHERE) continue;
      const natural = naturalOf(env, src),
        spread = natural && pictureBox(layer.size, layer.spot, [inner[2], inner[3]], natural);
      if (
        spread &&
        !layer.repeat.includes("no-repeat") &&
        (spread[2] < inner[2] - 1 || spread[3] < inner[3] - 1)
      )
        return "平铺的底图";
      const one = pictureIn(
        env,
        src,
        inner,
        radii.map((r, k) => Math.max(0, r - Math.max(widths[k]!, widths[(k + 3) % 4]!))),
        { size: layer.size, spot: layer.spot, natural, opacity, alt: "" },
        clip,
        m,
        u,
      );
      if (typeof one === "string") {
        if (one) return one;
        continue;
      }
      pictures.push(one);
      continue;
    }
    const [w, h] = layer.size === "auto" ? [inner[2], inner[3]] : backSize(layer.size, inner),
      [x, y] = backSpot(layer.spot, inner, w, h),
      covers = x <= 0.5 && y <= 0.5 && x + w >= inner[2] - 0.5 && y + h >= inner[3] - 0.5;
    if (!covers) return "渐变底没有铺满，或者是平铺的花纹";
    const ramp = rampIn(layer.css, w, h);
    if (!ramp) return "这种渐变写不成块";
    fills.push({
      fill: rampTo(ramp, [inner[0] + x, inner[1] + y, w, h], middle, env.names, opacity),
      ramp: { css: layer.css, size: layer.size, radius: Math.max(...radii) },
    });
  }
  fills.forEach(({ fill, ramp }, k) =>
    made.push({
      role: "ground",
      rect: middle,
      out: line / 2 + (k ? 0 : out),
      ramp,
      block: body(fill, {
        ...(k ? {} : shadow),
        ...(k === fills.length - 1 && !pictures.length ? stroke : {}),
      }),
    }),
  );
  made.push(...pictures);
  if (even && (!fills.length || pictures.length))
    made.push({
      role: "ground",
      rect: middle,
      out: line / 2 + (made.length ? 0 : out),
      ramp: null,
      block: body("none", { ...stroke, ...(made.length ? {} : shadow) }),
    });
  if (!even && seenEdge.some(Boolean))
    made.push(...edgesOf(env, rect, widths, edges, kinds, seenEdge, opacity, u));
  return made.map(({ block, role, rect: at, out: wide, ramp }) => ({
    node,
    role,
    order: laid.order,
    block,
    ...placed(m, pose, at),
    region: regionOf(m, at, wide),
    scale: pose.scale,
    lines: [],
    notes: [],
    drawn: null,
    ramp,
    pseudo,
    web: null,
  }));
}

const backSize = (size: string, [, , w, h]: Rect): [number, number] => {
  if (size === "cover" || size === "contain") return [w, h];
  const [a, b = "auto"] = size.split(" "),
    one = (text: string, whole: number) =>
      text === "auto" ? whole : text.endsWith("%") ? (parseFloat(text) / 100) * whole : px(text);
  return [one(a!, w), one(b, h)];
};
const backSpot = (spot: string, [, , w, h]: Rect, iw: number, ih: number): [number, number] => {
  const [a = "0%", b = "0%"] = spot.split(" "),
    one = (text: string, room: number) =>
      text.endsWith("%") ? (parseFloat(text) / 100) * room : px(text);
  return [one(a, w - iw), one(b, h - ih)];
};

function edgesOf(
  env: Env,
  [x, y, w, h]: Rect,
  widths: readonly number[],
  colors: readonly (readonly number[] | null)[],
  kinds: readonly string[],
  on: readonly boolean[],
  opacity: number,
  u: number,
): Made[] {
  const [t, r, b, l] = widths as [number, number, number, number],
    corners = [
      [
        [0, 0],
        [w, 0],
        [w - r, t],
        [l, t],
      ],
      [
        [w, 0],
        [w, h],
        [w - r, h - b],
        [w - r, t],
      ],
      [
        [w, h],
        [0, h],
        [l, h - b],
        [w - r, h - b],
      ],
      [
        [0, h],
        [0, 0],
        [l, t],
        [l, h - b],
      ],
    ] as const;
  return corners.flatMap((points, k): Made[] => {
    if (!on[k]) return [];
    const fill = inkOf(colors[k] as unknown as Parameters<typeof inkOf>[0], env.names, opacity),
      xs = points.map(p => p[0]),
      ys = points.map(p => p[1]),
      [left, top] = [Math.min(...xs), Math.min(...ys)],
      rect: Rect = [x + left, y + top, Math.max(...xs) - left, Math.max(...ys) - top];
    const dash = DASHES[kinds[k]!];
    if (dash) {
      const flat = k % 2 === 0,
        [cx, cy] = [three((rect[2] / 2) * u), three((rect[3] / 2) * u)];
      return [
        {
          role: "edge",
          rect,
          out: 0,
          ramp: null,
          block: {
            line: flat
              ? `0,${cy}->${three(rect[2] * u)},${cy}`
              : `${cx},0->${cx},${three(rect[3] * u)}`,
            stroke: fill,
            line_width: three(widths[k]! * u),
            dash,
          },
        },
      ];
    }
    const square = new Set(xs).size === 2 && new Set(ys).size === 2;
    return [
      {
        role: "edge",
        rect,
        out: 0,
        ramp: null,
        block: square
          ? { rect: "", fill }
          : {
              path: `M${points.map(p => `${three((p[0] - left) * u)},${three((p[1] - top) * u)}`).join(" L")} Z`,
              fill,
            },
      },
    ];
  });
}
