export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
export type Pose = { scale: number; turn: number; mirrored: boolean };

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const NEAR = 1e-4;

export const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

export const about = (m: Matrix, x: number, y: number): Matrix =>
  times(times([1, 0, 0, 1, x, y], m), [1, 0, 0, 1, -x, -y]);

export const at = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

export function poseOf([a, b, c, d]: Matrix): Pose | null {
  const mirrored = a * d - b * c < 0,
    [p, q] = mirrored ? [-a, -b] : [a, b],
    scale = Math.hypot(a, b);
  if (scale < NEAR) return null;
  const [r, s] = mirrored ? [b, -a] : [-b, a];
  if (Math.abs(c - r) > NEAR * 10 || Math.abs(d - s) > NEAR * 10) return null;
  return { scale, turn: (Math.atan2(q, p) * 180) / Math.PI, mirrored };
}

export function cover(
  m: Matrix,
  [x, y, w, h]: readonly number[],
): [number, number, number, number] {
  const corners = [at(m, x!, y!), at(m, x! + w!, y!), at(m, x!, y! + h!), at(m, x! + w!, y! + h!)],
    xs = corners.map(p => p[0]),
    ys = corners.map(p => p[1]),
    [left, top] = [Math.min(...xs), Math.min(...ys)];
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top];
}
