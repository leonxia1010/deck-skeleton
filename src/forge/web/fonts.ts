import { type Chrome, evaluate } from "../../deck/chrome.ts";

export type Asked = { family: string; text: string };
type Drawn = { familyName: string; postScriptName: string };
type Sample = { font: string; text: string };

const LAST_RESORT = ".LastResort",
  FALLBACKS = ["serif", "sans-serif"];

function gather(lang: string): Asked[] {
  const bare = (name: string) => name.trim().replace(/^["']|["']$/g, "");
  const own = new Set(Array.from(document.fonts, face => bare(face.family))),
    asked = new Map<string, Set<string>>();
  const scripts = [
    /[A-Za-z0-9]/g,
    /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\u{20000}-\u{3ffff}]/gu,
  ];
  document.querySelectorAll(`#stage .slide[lang="${lang}"]`).forEach(slide => {
    const words = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) {
      const { parentElement, nodeValue } = words.currentNode,
        names = getComputedStyle(parentElement!).fontFamily.split(",").map(bare);
      scripts.forEach((script, k) => {
        const family = names[k] ?? names[0]!,
          letters = nodeValue!.match(script);
        if (!letters || own.has(family)) return;
        if (!asked.has(family)) asked.set(family, new Set());
        letters.forEach(letter => asked.get(family)!.add(letter));
      });
    }
  });
  return Array.from(asked, ([family, letters]) => ({
    family,
    text: Array.from(letters).slice(0, 20).join(""),
  }));
}

function lay(samples: readonly Sample[]): void {
  document.documentElement.innerHTML = "<body></body>";
  for (const { font, text } of samples) {
    const line = document.createElement("p");
    line.textContent = text;
    line.style.fontFamily = font;
    document.body.append(line);
  }
}

export const fontsAsked = (chrome: Chrome, session: string, lang: string): Promise<Asked[]> =>
  evaluate(chrome, session, `(${gather.toString()})(${JSON.stringify(lang)})`);

async function drawn(
  chrome: Chrome,
  session: string,
  samples: readonly Sample[],
): Promise<Drawn[][]> {
  await evaluate(chrome, session, `(${lay.toString()})(${JSON.stringify(samples)})`);
  await chrome.call("DOM.enable", {}, session);
  await chrome.call("CSS.enable", {}, session);
  const { root } = await chrome.call("DOM.getDocument", { depth: 0 }, session);
  const { nodeIds } = await chrome.call(
    "DOM.querySelectorAll",
    { nodeId: root.nodeId, selector: "p" },
    session,
  );
  const fonts: Drawn[][] = [];
  for (const nodeId of nodeIds)
    fonts.push((await chrome.call("CSS.getPlatformFontsForNode", { nodeId }, session)).fonts);
  return fonts;
}

export async function fontLines(
  chrome: Chrome,
  session: string,
  asked: ReadonlyMap<string, readonly Asked[]>,
  written: (family: string) => boolean,
): Promise<string[]> {
  const asks = [...asked].flatMap(([lang, fonts]) => fonts.map(font => ({ lang, ...font })));
  if (!asks.length) return [];
  const fonts = await drawn(
    chrome,
    session,
    asks.flatMap(({ family, text }) =>
      FALLBACKS.flatMap(other => [`"${family}", ${other}`, other].map(font => ({ font, text }))),
    ),
  );
  const names = fonts.map(list =>
    list
      .map(font => font.postScriptName)
      .sort()
      .join(),
  );
  return asks.flatMap(({ lang, family }, k) => {
    const at = 4 * k,
      own = [...fonts[at]!, ...fonts[at + 2]!];
    if (own.some(font => font.familyName === LAST_RESORT))
      return [
        `${lang} 的字体「${family}」这台电脑上登记了，可是浏览器读不到它的文件，字会变成方块。重新装一次这款字体，或者在稿子里换一款`,
      ];
    const used =
      names[at] !== names[at + 1] ||
      names[at + 2] !== names[at + 3] ||
      own.some(font => font.familyName.toLowerCase() === family.toLowerCase());
    return used || !written(family)
      ? []
      : [
          `${lang} 的字体「${family}」这台电脑上没装，网页换成了别的字体，字的宽窄会不一样。装上它再查，或者在稿子里换一款`,
        ];
  });
}
