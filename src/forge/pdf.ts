import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { outTo } from "../deck/assets.ts";
import { Chrome, evaluate, load, openPage, workDir } from "../deck/chrome.ts";
import { exportName, versionName } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { checkOutput, outputOf, writeOutput } from "../deck/output.ts";
import { lay } from "../deck/topdf.ts";
import { purePath } from "../deck/topptx.ts";
import { oursInside } from "./audience.ts";
import { assemble } from "./build.ts";
import { type Deck, DECK_FILE } from "./deck.ts";
import type { Cut } from "./flatten.ts";
import type { Made } from "./order.ts";
import { sectionProblems } from "./stands.ts";
import { SCALE } from "./web/paint.ts";

const POINTS_PER_INCH = 72;
const CSS_PX_PER_INCH = 96;
const fitted = (width: number) =>
  `(() => { const css = document.createElement("style"); css.textContent = "html,body,#stage{width:${width}px!important}.slide.pdf{contain:strict}"; document.head.appendChild(css); if (window.DECK.still) window.DECK.still(); })()`;

export async function pdf(
  deck: Deck,
  view: Cut,
  langs: readonly string[],
  say: (line: string) => void,
  output?: string,
  keep = false,
): Promise<Made[]> {
  const odd = langs.find(l => !deck.langs.includes(l)),
    made: Made[] = [];
  if (odd) throw new DeckError(`${DECK_FILE} 的 langs 里没有 ${odd}`);
  if (output !== undefined) outTo(deck.home, purePath(output));
  const outs = langs.map(l =>
    outputOf(output, join(deck.home, exportName(deck.home, deck.config, view.id, l, ".pdf"))),
  );
  outs.forEach(checkOutput);
  const scratch = workDir("deck-pdf-");
  try {
    const [html, info] = await assemble(deck, view, false);
    const [width, height] = info.size;
    info.warnings.push(...sectionProblems(deck, view));
    for (const w of info.warnings) say("注意，" + w);
    const page = join(scratch.path, "print.html");
    writeFileSync(page, html);
    const chrome = Chrome.within(scratch.path);
    try {
      const s = await openPage(chrome);
      await chrome.call("Emulation.setEmulatedMedia", { media: "screen" }, s);
      for (const [k, l] of langs.entries()) {
        await load(chrome, s, page, l, "");
        const { count }: { count: number } = await evaluate(chrome, s, lay(l));
        await evaluate(chrome, s, fitted(width));
        const printed = await chrome.call(
          "Page.printToPDF",
          {
            paperWidth: width / SCALE / POINTS_PER_INCH,
            paperHeight: height / SCALE / POINTS_PER_INCH,
            marginTop: 0,
            marginBottom: 0,
            marginLeft: 0,
            marginRight: 0,
            scale: CSS_PX_PER_INCH / POINTS_PER_INCH / SCALE,
            printBackground: true,
            preferCSSPageSize: false,
          },
          s,
          600,
        );
        const out = purePath(outs[k]!.path);
        writeOutput(outs[k]!, Buffer.from(printed.data, "base64"));
        const ours = oursInside(deck.config.versions, info.held.get(l)!);
        say(`已转好 ${out}：${count} 页（${l}）`);
        say(`版本：${versionName(view.id, view.name)}`);
        if (ours) say(`注意，${ours}`);
        if (view.notes !== false)
          say(`讲稿不进 PDF。要带讲稿的用 pptx --version ${view.id}，别的参数照写`);
        made.push({ file: out, ours, warnings: info.warnings });
      }
    } finally {
      await chrome.close();
    }
    if (keep) say(`中间文件在 ${scratch.path}`);
  } finally {
    scratch.close(keep);
  }
  return made;
}
