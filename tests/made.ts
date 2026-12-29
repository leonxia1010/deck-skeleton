import { spawn, type Deck } from "./harness.ts";

export const MADE = [
  '<div class="body">',
  '  <p class="cut" style="position:absolute;left:0;top:0;width:500px;height:40px;overflow:hidden;margin:0">这一段字写得很长很长，框只有一行高，后面几行全被截掉了，看不见</p>',
  '  <div style="position:absolute;left:0;top:220px;width:800px">',
  '    <p class="under" style="margin:0">下面这段字</p>',
  '    <p class="over" style="position:absolute;left:20px;top:0;margin:0">上面这段字压在下面那段字上</p>',
  "  </div>",
  '  <div style="position:absolute;left:0;top:340px;width:900px;height:160px;background:#1f3a8a"></div>',
  '  <p style="position:absolute;left:40px;top:380px;width:800px;margin:0;color:#fff">叠在色块上的字</p>',
  '  <p style="position:absolute;left:0;top:560px;width:600px;margin:0">正文里有一处<span class="tiny" style="font-size:12px">小字</span></p>',
  "</div>",
  '<p class="wide" style="position:absolute;left:1700px;top:800px;margin:0;white-space:nowrap">这一行字伸到画布右边外面去了</p>',
  '<p class="num" style="position:absolute;right:75px;top:1010px;margin:0">9</p>',
].join("\n");

export function madePage(deck: Deck, name: string, inner: string): void {
  const langs: string[] = deck.config().langs;
  deck.write(
    `pages/07-${name}.html`,
    langs.map(l => `<section class="slide" lang="${l}">\n${inner}\n</section>\n`).join("\n"),
  );
}

export const SECRET = "成本价 30 万";

export function markInternal(deck: Deck): void {
  deck.write("pages/03-table.html", "<!-- for: internal -->\n" + deck.page("table"));
  deck.swap(
    "text",
    "<p>要在固定位置断行",
    `<p data-for="internal">${SECRET}</p>\n    <p>要在固定位置断行`,
  );
}

export function pdfText(path: string): string {
  return spawn(["pdftotext", "-layout", path, "-"], "/").out;
}

export function pdfInfo(path: string): { pages: number; size: string } {
  const out = spawn(["pdfinfo", path], "/").out;
  return {
    pages: Number(/^Pages:\s+(\d+)/m.exec(out)?.[1]),
    size: /^Page size:\s+(.+?)\s*$/m.exec(out)?.[1] ?? "",
  };
}
