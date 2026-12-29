import { inflateSync } from "node:zlib";
import type { Chrome } from "../src/deck/chrome.ts";
import { evaluate } from "../src/deck/chrome.ts";

export const RED_TO_BLUE = "红到蓝",
  GREEN_TO_YELLOW = "绿到黄",
  BLACK_TO_WHITE = "黑到白";

function firstPixel(png: Buffer): number[] {
  const kind = png[25]!,
    parts: Buffer[] = [];
  if (png[24] !== 8 || (kind !== 2 && kind !== 6))
    throw new Error(`截图不是每色 8 位的真彩色：位深 ${png[24]}，类型 ${kind}`);
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12)
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  return [...inflateSync(Buffer.concat(parts)).subarray(1, 4)];
}

function shadeOf([r, g, b]: number[]): string {
  if (g! < 90 && (r! > 60 || b! > 60)) return RED_TO_BLUE;
  if (g! > 110 && b! < 90) return GREEN_TO_YELLOW;
  if (Math.max(r!, g!, b!) - Math.min(r!, g!, b!) < 20 && r! > 60 && r! < 200)
    return BLACK_TO_WHITE;
  return `没画出渐变（这一点是 ${r},${g},${b}）`;
}

export async function shadeAt(chrome: Chrome, session: string, css: string): Promise<string> {
  const at: number[] | null = await evaluate(
    chrome,
    session,
    `(() => { const n = document.querySelector(${JSON.stringify(css)}), b = n && n.getBoundingClientRect(); return b && b.width ? [b.left + b.width / 2, b.top + b.height / 2] : null; })()`,
  );
  if (!at) return "页面上没有这一块";
  const { data } = await chrome.call(
    "Page.captureScreenshot",
    {
      format: "png",
      clip: { x: Math.floor(at[0]!), y: Math.floor(at[1]!), width: 1, height: 1, scale: 1 },
    },
    session,
  );
  return shadeOf(firstPixel(Buffer.from(data, "base64")));
}
