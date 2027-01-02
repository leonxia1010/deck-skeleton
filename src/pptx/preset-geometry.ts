import table from "./preset-geometry.json";

export type Shade = "norm" | "darken" | "darkenLess" | "lighten" | "lightenLess";
export type Layer = Readonly<{ d: string; fill: Shade | null; stroke: boolean }>;
export type Drawing = Readonly<{
  layers: readonly Layer[];
  insets: readonly [number, number, number, number];
  wrap?: false;
}>;

export type PathDef = Readonly<{
  w?: number;
  h?: number;
  fill?: string;
  stroke?: boolean;
  d: string;
}>;
export type ShapeDef = Readonly<{
  av: readonly string[];
  gd: readonly string[];
  rect?: string;
  paths: readonly PathDef[];
}>;

const DEFINITIONS: Readonly<Record<string, ShapeDef>> = table;
const DEGREE = 60000;
const TURN = 2 * Math.PI;
const CONSTANTS: Readonly<Record<string, number>> = {
  cd2: 10800000,
  cd4: 5400000,
  cd8: 2700000,
  "3cd4": 16200000,
  "3cd8": 8100000,
  "5cd8": 13500000,
  "7cd8": 18900000,
};

export function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

const radians = (angle: number) => ((angle / DEGREE) * Math.PI) / 180;
const angleOf = (y: number, x: number) => ((Math.atan2(y, x) * 180) / Math.PI) * DEGREE;

const FORMULAS: Readonly<Record<string, (x: number, y: number, z: number) => number>> = {
  "*/": (x, y, z) => (z ? (x * y) / z : 0),
  "+-": (x, y, z) => x + y - z,
  "+/": (x, y, z) => (z ? (x + y) / z : 0),
  "?:": (x, y, z) => (x > 0 ? y : z),
  abs: x => Math.abs(x),
  at2: (x, y) => angleOf(y, x),
  cat2: (x, y, z) => x * Math.cos(Math.atan2(z, y)),
  cos: (x, y) => x * Math.cos(radians(y)),
  max: (x, y) => Math.max(x, y),
  min: (x, y) => Math.min(x, y),
  mod: (x, y, z) => Math.sqrt(x * x + y * y + z * z),
  pin: (x, y, z) => (y < x ? x : y > z ? z : y),
  sat2: (x, y, z) => x * Math.sin(Math.atan2(z, y)),
  sin: (x, y) => x * Math.sin(radians(y)),
  sqrt: x => Math.sqrt(x),
  tan: (x, y) => x * Math.tan(radians(y)),
  val: x => x,
};

function builtins(w: number, h: number): Map<string, number> {
  const ss = Math.min(w, h);
  const values = new Map<string, number>(Object.entries(CONSTANTS));
  for (const [key, value] of Object.entries({
    w,
    h,
    ss,
    ls: Math.max(w, h),
    l: 0,
    t: 0,
    r: w,
    b: h,
    hc: w / 2,
    vc: h / 2,
  }))
    values.set(key, value);
  for (const n of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) {
    values.set(`wd${n}`, w / n);
    values.set(`hd${n}`, h / n);
    values.set(`ssd${n}`, ss / n);
  }
  return values;
}

function evaluate(definition: ShapeDef, w: number, h: number): (token: string) => number {
  const values = builtins(w, h);
  const read = (token: string): number => {
    const value = values.has(token) ? values.get(token)! : Number(token);
    if (Number.isNaN(value)) throw new Error(`unknown guide ${token}`);
    return value;
  };
  for (const guide of [...definition.av, ...definition.gd]) {
    const [name, op, ...args] = guide.split(" ") as [string, string, ...string[]];
    const [x = 0, y = 0, z = 0] = args.map(read);
    values.set(name, FORMULAS[op]!(x, y, z));
  }
  return read;
}

function parametric(angle: number, rx: number, ry: number): number {
  const t = Math.atan2(rx * Math.sin(angle), ry * Math.cos(angle));
  return t + TURN * Math.round((angle - t) / TURN);
}

function trace(path: PathDef, read: (token: string) => number, w: number, h: number): string {
  const [sx, sy] = [path.w ? w / path.w : 1, path.h ? h / path.h : 1];
  const tokens = path.d.split(" ");
  const out: string[] = [];
  let [x, y] = [0, 0];
  let [startX, startY] = [0, 0];
  const take = () => read(tokens.shift()!);
  const pointText = () => {
    [x, y] = [take() * sx, take() * sy];
    return `${num(x)},${num(y)}`;
  };
  while (tokens.length) {
    const op = tokens.shift()!;
    if (op === "M") {
      out.push(`M${pointText()}`);
      [startX, startY] = [x, y];
    } else if (op === "L") out.push(`L${pointText()}`);
    else if (op === "Q") out.push(`Q${pointText()} ${pointText()}`);
    else if (op === "C") out.push(`C${pointText()} ${pointText()} ${pointText()}`);
    else if (op === "Z") {
      out.push("Z");
      [x, y] = [startX, startY];
    } else {
      const [wR, hR] = [take(), take()];
      const [rx, ry] = [wR * sx, hR * sy];
      const [start, sweep] = [radians(take()), radians(take())];
      const [from, to] = [parametric(start, wR, hR), parametric(start + sweep, wR, hR)];
      const [cx, cy] = [x - rx * Math.cos(from), y - ry * Math.sin(from)];
      const pieces = Math.max(1, Math.ceil(Math.abs(to - from) / (Math.PI / 2) - 1e-9));
      for (let k = 1; k <= pieces; k++) {
        const t = from + ((to - from) * k) / pieces;
        [x, y] = [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
        out.push(`A${num(rx)},${num(ry)} 0 0 ${to > from ? 1 : 0} ${num(x)},${num(y)}`);
      }
    }
  }
  return out.join(" ");
}

export function presetDrawing(
  name: string,
  w: number,
  h: number,
  adjust: Readonly<Record<string, string>> = {},
): Drawing | null {
  const definition = DEFINITIONS[name];
  if (!definition) return null;
  return drawing(
    {
      ...definition,
      av: definition.av.map(guide => adjust[guide.slice(0, guide.indexOf(" "))] ?? guide),
    },
    w,
    h,
  );
}

export function drawing(definition: ShapeDef, w: number, h: number): Drawing {
  const read = evaluate(definition, w, h);
  const layers = definition.paths.map((path): Layer => ({
    d: trace(path, read, w, h),
    fill: path.fill === "none" ? null : ((path.fill ?? "norm") as Shade),
    stroke: path.stroke !== false,
  }));
  if (definition.rect === undefined) return { layers, insets: [0, 0, w, h], wrap: false };
  const [l, t, r, b] = definition.rect.split(" ").map(read) as [number, number, number, number];
  return { layers, insets: [l, t, w - r, h - b] };
}
