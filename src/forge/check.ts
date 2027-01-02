import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { assetsIn } from "../deck/assets.ts";
import { readText } from "../deck/build.ts";
import { Chrome, evaluate, load, openPage, workDir } from "../deck/chrome.ts";
import { DeckError } from "../deck/error.ts";
import { textAt } from "../deck/read.ts";
import { originalOf } from "../pptx/blocks/image.ts";
import { plainText } from "../pptx/text.ts";
import { assemble, FRONT, stampIds } from "./build.ts";
import { blockWhere, type Deck, isRaw, type Json, layersOf, loadDeck, type Raw } from "./deck.ts";
import { sourceTexts } from "./edit.ts";
import { type Cut, cutOf, flatten } from "./flatten.ts";
import { PHOTO } from "./kit.ts";
import { blanksIn } from "./kitfit.ts";
import { linkProblems } from "./links.ts";
import { motionProblems, textOf } from "./motion.ts";
import { cellsIn } from "./rows.ts";
import { chartProblems, turnProblems, variantProblems } from "./stands.ts";
import { drift, keptLine, requireImported } from "./template-state.ts";
import { type Asked, fontLines, fontsAsked } from "./web/fonts.ts";
import { type Overflow, overflowScript, overflowText } from "./web/overflow.ts";
import { SCALE } from "./web/paint.ts";

const LOST = {
  missing: "找不到",
  outside: "不是稿子目录里的路径",
  unreadable: "读不出来",
  strange: "不是 EMF、WMF 图片",
} as const;

type Found = { page: string; n: number; found: { kind: string; text: string }[] };

function strayLinks(root: string): string[] {
  const { stray } = assetsIn(root);
  return stray.length
    ? [
        `${stray.join("、")} 是链接，指到稿子目录外面，或者指的文件已经不在。把稿子拷给别人时带不上它。把文件本身放进 assets/，不要了就删掉`,
      ]
    : [];
}

function originalLost(root: string, block: Raw, picture: string): string[] {
  const original =
    isRaw(block.vector) && statSync(picture, { throwIfNoEntry: false })?.isFile()
      ? originalOf(block, readFileSync(picture), {
          env: { baseDir: root, assetDirs: [], deckRoot: root },
        })
      : null;
  return original && "lost" in original
    ? [
        `的原图${original.file ? ` ${original.file} ${LOST[original.lost]}` : "没写文件名"}，转 PPTX 时放的是 PNG`,
      ]
    : [];
}

function leftIn(root: string, block: Raw, blank: (left: Json) => boolean): string[] {
  const { group, table, chart } = block,
    picture = typeof block.image === "string" ? resolve(root, block.image) : "";
  if (Array.isArray(group)) return (group as Raw[]).flatMap(b => leftIn(root, b, blank));
  const texts = Array.isArray(table)
    ? table.flatMap(row => cellsIn(row).map(cell => plainText(cell)))
    : [textOf(block) ?? ""];
  const words = [...new Set(texts.flatMap(text => text.split("\n")).filter(blank))];
  const rows =
    isRaw(chart) && isRaw(chart.data) && Array.isArray(chart.data.table)
      ? chart.data.table.slice(1).map(row => cellsIn(row).slice(1))
      : [];
  return [
    ...(words.length ? [`的${words.map(word => `「${word}」`).join("")}是占位的字，还没换`] : []),
    ...(blank(rows) ? ["的数字是样页里的例子，还没换"] : []),
    ...(picture.endsWith(".svg") &&
    statSync(picture, { throwIfNoEntry: false })?.isFile() &&
    textAt(picture) === PHOTO.svg
      ? ["是占位的图，还没换"]
      : []),
    ...originalLost(root, block, picture),
  ].map(what => `块 ${block.id} ${what}`);
}

function leftOver(deck: Deck, cut: Cut, lang: string): string[] {
  const { doc, pages } = flatten(deck, lang, cut),
    blank = blanksIn(lang),
    panels = doc.panels as Raw[];
  const said = (where: string, blocks: readonly Raw[]) =>
    blocks.flatMap(block => leftIn(deck.root, block, blank)).map(what => `${where}：${what}`);
  return [
    ...layersOf(deck).flatMap(([where, layer]) =>
      said(blockWhere(where, lang)(null), layer.blocks.get(lang)!),
    ),
    ...pages.flatMap((page, k) =>
      said(`第 ${k + 1} 页 ${page.name}（${lang}）`, panels[k]!.blocks as Raw[]),
    ),
  ];
}

export async function check(
  root: string,
  lang: string | null,
  say: (line: string) => void = line => console.log(line),
): Promise<string[]> {
  const deck = loadDeck(root);
  requireImported(deck);
  stampIds(deck, say);
  if (lang && !deck.langs.includes(lang)) throw new DeckError(`deck.forge 的 langs 里没有 ${lang}`);
  const byAudience = new Map<string, string>();
  for (const [vid, v] of deck.config.versions)
    if (!byAudience.has(v.audience)) byAudience.set(v.audience, vid);
  const script = readText(join(FRONT, "layout.js"));
  const changed = drift(deck),
    kept = keptLine(deck),
    asked = new Map<string, Asked[]>();
  if (kept) say(kept);
  const lines: string[] = [
    ...(changed ? [changed] : []),
    ...motionProblems(deck),
    ...chartProblems(deck, lang ? [lang] : deck.langs),
    ...turnProblems(deck, lang ? [lang] : deck.langs),
    ...linkProblems(deck, lang ? [lang] : deck.langs),
    ...strayLinks(root),
    ...variantProblems(deck),
  ];
  const work = workDir("deck-check-");
  const chrome = Chrome.within(work.path);
  try {
    const s = await openPage(chrome);
    for (const [audience, vid] of byAudience) {
      const cut = { ...cutOf(deck, { vid }), parked: false };
      const [html, info] = await assemble(deck, cut, false);
      lines.push(...info.warnings);
      const page = join(work.path, `check-${audience}.html`);
      writeFileSync(page, html);
      for (const l of lang ? [lang] : deck.langs) {
        await load(chrome, s, page, l, script);
        await evaluate(chrome, s, "window.DECK.still && window.DECK.still()");
        asked.set(l, [...(asked.get(l) ?? []), ...(await fontsAsked(chrome, s, l))]);
        const pages: Found[] = await evaluate(
          chrome,
          s,
          `window.__deckLayout(${JSON.stringify(l)})`,
        );
        for (const p of pages)
          for (const f of p.found)
            if (f.kind !== "cut" && f.kind !== "layout")
              lines.push(`第 ${p.n} 页 ${p.page}（${l}）：${f.text}`);
        const over: Overflow[] = await evaluate(chrome, s, overflowScript(l, SCALE));
        for (const o of over) lines.push(`第 ${o.n} 页 ${o.page}（${l}）：${overflowText(o)}`);
        lines.push(...leftOver(deck, cut, l));
      }
    }
    const sources = [...sourceTexts(root).values()].join("\n");
    lines.push(...(await fontLines(chrome, s, asked, family => sources.includes(family))));
  } finally {
    await chrome.close();
    work.close(false);
  }
  const found = [...new Set(lines)];
  for (const line of found) say("注意，" + line);
  say(
    found.length ? `版面查完：${found.length} 处要看` : "版面查完：没有字超出框、叠住、超出画布的",
  );
  return found;
}
