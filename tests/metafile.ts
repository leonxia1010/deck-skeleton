type Rgb = readonly [r: number, g: number, b: number];
type Rgba = readonly [r: number, g: number, b: number, a: number];
export type Mark = Readonly<{
  shape: "rect" | "ellipse";
  box: readonly [left: number, top: number, right: number, bottom: number];
  fill: Rgb;
}>;
export type Bitmap = Readonly<{ width: number; height: number; pixels: readonly Rgba[] }>;
type Field = readonly [size: 1 | 2 | 4 | "f", ...values: number[]];
type Bytes = Uint8Array<ArrayBuffer>;

const DPI = 96,
  MM = 254,
  HUNDREDTHS = 2540 / DPI;
const NO_PEN = 0x80000008;

function pack(...fields: readonly Field[]): Bytes {
  const width = (size: Field[0]) => (size === "f" ? 4 : size);
  const view = new DataView(
    new ArrayBuffer(
      fields.reduce((sum, [size, ...values]) => sum + width(size) * values.length, 0),
    ),
  );
  let at = 0;
  for (const [size, ...values] of fields)
    for (const value of values) {
      if (size === "f") view.setFloat32(at, value, true);
      else if (size === 4) view.setUint32(at, value, true);
      else if (size === 2) view.setUint16(at, value, true);
      else view.setUint8(at, value);
      at += width(size);
    }
  return new Uint8Array(view.buffer);
}

function join(...parts: readonly Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (out.set(part, at), at + part.length), 0);
  return out;
}

const colour = ([r, g, b]: Rgb) => r | (g << 8) | (b << 16);
export const record = (type: number, ...data: readonly Uint8Array[]): Bytes =>
  join(pack([4, type, 8 + data.reduce((sum, { length }) => sum + length, 0)]), ...data);

export function emf(
  width: number,
  height: number,
  records: readonly Uint8Array[],
  frame: readonly number[] = [
    0,
    0,
    Math.round(width * HUNDREDTHS),
    Math.round(height * HUNDREDTHS),
  ],
  bounds: readonly number[] = [0, 0, width - 1, height - 1],
): Bytes {
  const end = record(14, pack([4, 0, 0, 20])),
    size = 108 + records.reduce((sum, { length }) => sum + length, 0) + end.length;
  const head = pack(
    [4, 1, 108, ...bounds, ...frame, 0x464d4520, 0x10000, size, records.length + 2],
    [2, 9, 0],
    [4, 0, 0, 0, (MM / 25.4) * DPI, (MM / 25.4) * DPI, MM, MM, 0, 0, 0, MM * 1000, MM * 1000],
  );
  return join(head, ...records, end);
}

export function drawing(
  width: number,
  height: number,
  marks: readonly Mark[],
  frame?: readonly number[],
  bounds?: readonly number[],
): Bytes {
  const records = marks.flatMap(({ shape, box, fill }, k) => [
    record(39, pack([4, k + 1, 0, colour(fill), 0])),
    record(37, pack([4, k + 1])),
    record(shape === "rect" ? 43 : 42, pack([4, ...box])),
  ]);
  return emf(width, height, [record(37, pack([4, NO_PEN])), ...records], frame, bounds);
}

export const plus = (type: number, flags: number, data: Uint8Array): Bytes =>
  join(pack([2, type, flags], [4, 12 + data.length, data.length]), data);
export const comment = (...inside: readonly Uint8Array[]): Bytes => {
  const data = join(pack([4, 0x2b464d45]), ...inside);
  return record(70, pack([4, data.length]), data);
};

export type Plus = Readonly<{
  claims?: readonly [width: number, height: number];
  format?: number;
  source?: readonly number[];
  at?: readonly number[];
  before?: readonly Uint8Array[];
  after?: readonly Uint8Array[];
  pieces?: number;
  classic?: readonly Uint8Array[];
  frame?: readonly number[];
}>;

export function emfPlus({ width, height, pixels }: Bitmap, how: Plus = {}): Bytes {
  const {
    claims = [width, height],
    format = 0x000e200b,
    source = [0, 0, width, height],
    at = [0, 0, width, height],
    before = [],
    after = [],
    pieces = 1,
    classic = [],
    frame,
  } = how;
  const times = (value: number, alpha: number) => Math.round((value * alpha) / 255);
  const image = join(
    pack([4, 0xdbc01002, 1, ...claims, claims[0] * 4, format, 0]),
    pack([1, ...pixels.flatMap(([r, g, b, a]) => [times(b, a), times(g, a), times(r, a), a])]),
  );
  const step = Math.ceil(image.length / pieces / 4) * 4;
  const objects = Array.from({ length: pieces }, (_, k) => {
    const part = image.subarray(k * step, (k + 1) * step),
      last = k === pieces - 1;
    return comment(
      plus(0x4008, 0x0500 | (last ? 0 : 0x8000), last ? part : join(pack([4, image.length]), part)),
    );
  });
  return emf(
    width,
    height,
    [
      comment(plus(0x4001, 0, pack([4, 0xdbc01002, 1, DPI, DPI]))),
      ...before,
      ...objects,
      comment(plus(0x401a, 0, pack([4, 0xffffffff, 2], ["f", ...source, ...at]))),
      ...after,
      ...classic,
      comment(plus(0x4002, 0, new Uint8Array(0))),
    ],
    frame,
  );
}

export const floats = (...values: readonly number[]): Bytes => pack(["f", ...values]);

export function wmf(
  width: number,
  height: number,
  marks: readonly Mark[],
  placeable = true,
): Bytes {
  const words = (kind: number, ...data: readonly Uint8Array[]) =>
    join(pack([4, 3 + data.reduce((sum, { length }) => sum + length, 0) / 2], [2, kind]), ...data);
  const records = marks.length
    ? [
        words(0x0103, pack([2, 8])),
        words(0x020b, pack([2, 0, 0])),
        words(0x020c, pack([2, height, width])),
        words(0x02fa, pack([2, 5, 0, 0], [4, 0])),
        words(0x012d, pack([2, 0])),
        ...marks.flatMap(({ shape, box: [left, top, right, bottom], fill }, k) => [
          words(0x02fc, pack([2, 0], [4, colour(fill)], [2, 0])),
          words(0x012d, pack([2, k + 1])),
          words(shape === "rect" ? 0x041b : 0x0418, pack([2, bottom, right, top, left])),
        ]),
      ]
    : [];
  const body = join(...records, words(0));
  const head = pack(
    [2, 1, 9, 0x300],
    [4, 9 + body.length / 2],
    [2, marks.length + 1],
    [4, 12],
    [2, 0],
  );
  if (!placeable) return join(head, body);
  const first = pack([4, 0x9ac6cdd7], [2, 0, 0, 0, width, height, 96], [4, 0]);
  const sum = [...new Uint16Array(first.buffer)].reduce((all, word) => all ^ word, 0);
  return join(first, pack([2, sum]), head, body);
}
