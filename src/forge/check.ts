import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { assetsIn } from "../deck/assets.ts";
import { readText } from "../deck/build.ts";
import { Chrome, evaluate, load, openPage, workDir } from "../deck/chrome.ts";
import { DeckError } from "../deck/error.ts";
import { assemble, FRONT, stampIds } from "./build.ts";
import { loadDeck } from "./deck.ts";
import { cutOf } from "./flatten.ts";
import { drift, keptLine, requireImported } from "./import.ts";
import { motionProblems } from "./motion.ts";
import { type Overflow, overflowScript, overflowText } from "./web/overflow.ts";
import { SCALE } from "./web/paint.ts";

type Found = { page: string; n: number; found: { kind: string; text: string }[] };

function strayLinks(root: string): string[] {
  const { stray } = assetsIn(root);
  return stray.length ? [`${stray.join("、")} 是链接，指到稿子目录外面，或者指的文件已经不在。把稿子拷给别人时带不上它。把文件本身放进 assets/，不要了就删掉`] : [];
}

export async function check(root: string, lang: string | null, say: (line: string) => void = line => console.log(line)): Promise<string[]> {
  const deck = loadDeck(root);
  requireImported(deck);
  stampIds(deck, say);
  if (lang && !deck.langs.includes(lang)) throw new DeckError(`deck.forge 的 langs 里没有 ${lang}`);
  const byAudience = new Map<string, string>();
  for (const [vid, v] of deck.config.versions) if (!byAudience.has(v.audience)) byAudience.set(v.audience, vid);
  const script = readText(join(FRONT, "layout.js"));
  const work = workDir("deck-check-");
  const chrome = Chrome.within(work.path);
  const changed = drift(deck), kept = keptLine(deck);
  if (kept) say(kept);
  const lines: string[] = [...(changed ? [changed] : []), ...motionProblems(deck), ...strayLinks(root)];
  try {
    const s = await openPage(chrome);
    for (const [audience, vid] of byAudience) {
      const [html, info] = await assemble(deck, cutOf(deck, { vid }), false);
      lines.push(...info.warnings);
      const page = join(work.path, `check-${audience}.html`);
      writeFileSync(page, html);
      for (const l of lang ? [lang] : deck.langs) {
        await load(chrome, s, page, l, script);
        await evaluate(chrome, s, "window.DECK.still && window.DECK.still()");
        const pages: Found[] = await evaluate(chrome, s, `window.__deckLayout(${JSON.stringify(l)})`);
        for (const p of pages) for (const f of p.found) if (f.kind !== "cut" && f.kind !== "layout") lines.push(`第 ${p.n} 页 ${p.page}（${l}）：${f.text}`);
        const over: Overflow[] = await evaluate(chrome, s, overflowScript(l, SCALE));
        for (const o of over) lines.push(`第 ${o.n} 页 ${o.page}（${l}）：${overflowText(o)}`);
      }
    }
  } finally {
    await chrome.close();
    work.close(false);
  }
  const found = [...new Set(lines)];
  for (const line of found) say("注意，" + line);
  say(found.length ? `版面查完：${found.length} 处要看` : "版面查完：没有字超出框、叠住、超出画布的");
  return found;
}
