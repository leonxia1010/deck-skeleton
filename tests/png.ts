import { unzlibSync } from "fflate";

export function pixels(png: Uint8Array): Uint8Array[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const depth = png[25] === 6 ? 4 : 3;
  const chunks: Uint8Array[] = [];
  for (let at = 8; at < png.length;) {
    const length = view.getUint32(at);
    if (String.fromCharCode(...png.subarray(at + 4, at + 8)) === "IDAT")
      chunks.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const joined = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  chunks.reduce((offset, chunk) => (joined.set(chunk, offset), offset + chunk.length), 0);
  const raw = unzlibSync(joined);
  const stride = width * depth;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x]!;
      const left = x >= depth ? out[y * stride + x - depth]! : 0;
      const up = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const corner = x >= depth && y > 0 ? out[(y - 1) * stride + x - depth]! : 0;
      const guess = left + up - corner;
      const paeth = [left, up, corner].reduce((best, candidate) =>
        Math.abs(guess - candidate) < Math.abs(guess - best) ? candidate : best,
      );
      const predictor = [0, left, up, (left + up) >> 1, paeth][filter]!;
      out[y * stride + x] = (value + predictor) & 255;
    }
  }
  return Array.from({ length: width * height }, (_, index) =>
    out.subarray(index * depth, index * depth + depth),
  );
}
