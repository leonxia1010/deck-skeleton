import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "./args.ts";
import { assemble } from "./build.ts";
import { asUri, Chrome, evaluate, load, openPage, workDir } from "./chrome.ts";
import { readConfig, type Config } from "./config.ts";
import { DeckError } from "./error.ts";
import { readText } from "./read.ts";

export const KINDS = ["cut", "canvas", "overlap", "small", "number", "layout"] as const;
export type Kind = (typeof KINDS)[number];
export type Finding = { page: string; n: number; lang: string; kind: Kind; text: string };

const HELP = `usage: check [-h] [--lang LANG]

查版面：字被截断、字超出画布、字压着字、字号小于 16px、页码和实际顺序对不上，还有哪些块叠在一起、超出内容区、没写位置。只报出来，不改文件

options:
  -h, --help   show this help message and exit
  --lang LANG  只查这一种语言`;

export async function inspect(
  root: string,
  cfg: Config,
  langs: string[],
  audiences: string[],
): Promise<Finding[]> {
  const script = readText(join(root, "skeleton", "layout.js"));
  const work = workDir("deck-check-");
  const chrome = Chrome.within(work.path);
  const out: Finding[] = [];
  try {
    const s = await openPage(chrome);
    for (const audience of audiences) {
      const [html] = await assemble(root, cfg, {
        view: { audience, notes: "internal" },
        inline: false,
        notesUi: false,
      });
      const page = join(work.path, `check-${audience}.html`);
      writeFileSync(
        page,
        html.replace("<head>", () => `<head><base href="${asUri(root)}/">`),
      );
      for (const lang of langs) {
        await load(chrome, s, page, lang, script);
        const pages: { page: string; n: number; found: { kind: Kind; text: string }[] }[] =
          await evaluate(chrome, s, `window.__deckLayout(${JSON.stringify(lang)})`);
        for (const p of pages)
          for (const f of p.found) out.push({ page: p.page, n: p.n, lang, ...f });
      }
    }
  } finally {
    await chrome.close();
    work.close(false);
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
  const langs = cfg.langs;
  if (lang && !langs.includes(lang)) throw new DeckError(`deck.json 的 langs 里没有 ${lang}`);
  const audiences = [...new Set([...cfg.versions.values()].map(v => v.audience))];
  const found = [
    ...new Set(
      (await inspect(root, cfg, lang ? [lang] : langs, audiences)).map(
        f => `${f.page}（${f.lang}）：${f.text}`,
      ),
    ),
  ];
  for (const line of found) console.log("注意，" + line);
  console.log(
    found.length ? `版面查完：${found.length} 处要看` : "版面查完：没有叠住、超出、没写位置的",
  );
}
