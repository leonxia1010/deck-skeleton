import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "./args.ts";
import { assemble, loadVersions, readConfig, readText } from "./build.ts";
import { Chrome } from "./chrome.ts";
import { DeckError } from "./error.ts";
import type { Obj } from "./json.ts";
import { asUri, evaluate, load, openPage } from "./topptx.ts";

const HELP = `usage: check [-h] [--lang LANG]

查版面：哪些块叠在一起、超出内容区、字比框大、没写位置。只报出来，不改文件

options:
  -h, --help   show this help message and exit
  --lang LANG  只查这一种语言`;

async function looked(root: string, cfg: Obj, langs: string[], audiences: string[], work: string): Promise<string[]> {
  const script = readText(join(root, "skeleton", "layout.js"));
  const chrome = Chrome.open(join(work, "chrome"));
  const out: string[] = [];
  try {
    const s = await openPage(chrome);
    for (const audience of audiences) {
      const [html] = await assemble(root, cfg, { view: { audience, notes: "internal" }, inline: false, notesUi: false });
      const page = join(work, `check-${audience}.html`);
      writeFileSync(page, html.replace("<head>", () => `<head><base href="${asUri(root)}/">`));
      for (const lang of langs) {
        await load(chrome, s, page, lang, script);
        const pages: { page: string; found: string[] }[] = await evaluate(chrome, s, `window.__deckLayout(${JSON.stringify(lang)})`);
        for (const p of pages) {
          for (const found of p.found) {
            const line = `${p.page}（${lang}）：${found}`;
            if (!out.includes(line)) out.push(line);
          }
        }
      }
    }
  } finally {
    await chrome.close();
  }
  return out;
}

export async function main(root: string, argv: string[]): Promise<void> {
  const a = parseArgs(HELP, [{ long: "--lang", takes: true }], argv);
  if (a === null) {
    console.log(HELP);
    return;
  }
  const lang = a.get("--lang") as string | undefined;
  const cfg = readConfig(root);
  const langs = cfg.langs as string[];
  if (lang && !langs.includes(lang)) throw new DeckError(`deck.json 的 langs 里没有 ${lang}`);
  const audiences = [...new Set([...loadVersions(cfg).values()].map(v => v.audience))];
  const work = mkdtempSync(join(tmpdir(), "deck-check-"));
  let found: string[];
  try {
    found = await looked(root, cfg, lang ? [lang] : langs, audiences, work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  for (const line of found) console.log("注意，" + line);
  console.log(found.length ? `版面查完：${found.length} 处要看` : "版面查完：没有叠住、超出、没写位置的");
}
