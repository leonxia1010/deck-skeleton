import { spawn, type Deck } from "./harness.ts";

export const SECRET = "成本价 30 万";

export function markInternal(deck: Deck): void {
  deck.write("pages/03-table.html", "<!-- for: internal -->\n" + deck.page("table"));
  deck.swap("text", "<p>要在固定位置断行", `<p data-for="internal">${SECRET}</p>\n    <p>要在固定位置断行`);
}

export function pdfText(path: string): string {
  return spawn(["pdftotext", "-layout", path, "-"], "/").out;
}

export function pdfInfo(path: string): { pages: number; size: string } {
  const out = spawn(["pdfinfo", path], "/").out;
  return { pages: Number(/^Pages:\s+(\d+)/m.exec(out)?.[1]), size: /^Page size:\s+(.+?)\s*$/m.exec(out)?.[1] ?? "" };
}
