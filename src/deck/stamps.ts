import { createHash } from "node:crypto";
import { statSync } from "node:fs";

export type Stamp = Map<string, string>;

export function sha1(data: string | Uint8Array): string {
  return createHash("sha1").update(data).digest("hex").slice(0, 12);
}

export function stamps(paths: string[]): Stamp {
  const out: Stamp = new Map();
  for (const p of paths) {
    try {
      const st = statSync(p, { bigint: true });
      out.set(p, `${st.mtimeNs} ${st.size}`);
    } catch {}
  }
  return out;
}

export function sameStamps(a: Stamp, b: Stamp): boolean {
  return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
}
