import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, load, openPage, workDir } from "../deck/chrome.ts";
import { exportName, versionName } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { lay, WIDE_IN } from "../deck/topdf.ts";
import { purePath } from "../deck/topptx.ts";
import { assemble, stampIds } from "./build.ts";
import { loadDeck } from "./deck.ts";
import { versionOf } from "./flatten.ts";

export async function pdf(root: string, vid: string, lang: string | null, output: string | null, keep: boolean): Promise<void> {
  const deck = loadDeck(root);
  stampIds(deck, line => console.log(line));
  const view = versionOf(deck, vid);
  if (lang && !deck.langs.includes(lang)) throw new DeckError(`deck.forge 的 langs 里没有 ${lang}`);
  const langs = lang ? [lang] : deck.langs;
  if (output !== null && langs.length > 1) throw new DeckError("-o 只能和 --lang 一起用：一种语言一个文件");
  const scratch = workDir("deck-pdf-");
  try {
    const [html, info] = await assemble(deck, vid, false);
    for (const w of info.warnings) console.log("注意，" + w);
    const page = join(scratch.path, "print.html");
    writeFileSync(page, html);
    const chrome = Chrome.open(join(scratch.path, "chrome"));
    try {
      const s = await openPage(chrome);
      await chrome.call("Emulation.setEmulatedMedia", { media: "screen" }, s);
      for (const l of langs) {
        await load(chrome, s, page, l, "");
        const { count }: { count: number } = await evaluate(chrome, s, lay(l));
        const printed = await chrome.call("Page.printToPDF", {
          paperWidth: WIDE_IN[0], paperHeight: WIDE_IN[1], marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0,
          scale: 2 / 3, printBackground: true, preferCSSPageSize: false,
        }, s, 600);
        const out = output !== null ? purePath(output) : join(root, exportName(root, deck.config, vid, l, ".pdf"));
        writeFileSync(out + ".tmp", Buffer.from(printed.data, "base64"));
        renameSync(out + ".tmp", out);
        console.log(`已转好 ${out}：${count} 页（${l}）`);
        console.log(`版本：${versionName(vid, view.name)}`);
        if (view.audience !== "external") console.log("注意，这一份带着只给自己人的内容，不要发给客户");
        if (view.notes !== false) console.log("讲稿不进 PDF。要带讲稿的用 pptx --presenter");
      }
    } finally {
      await chrome.close();
    }
    if (keep) console.log(`中间文件在 ${scratch.path}`);
  } finally {
    scratch.close(keep);
  }
}
