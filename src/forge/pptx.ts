import { basename, join } from "node:path";
import { keepIn, outTo } from "../deck/assets.ts";
import { exportName, versionName } from "../deck/config.ts";
import { checkOutput, outputOf, writeOutput } from "../deck/output.ts";
import { validateDocument } from "../pptx/parser.ts";
import { renderDocument } from "../pptx/renderer.ts";
import type { JsonObject } from "../pptx/schema.ts";
import { carriesNotes, everyLayer, oursInside } from "./audience.ts";
import { applyBaselines, markBaselines } from "./baseline.ts";
import type { Deck, Raw } from "./deck.ts";
import { type Cut, flatten } from "./flatten.ts";
import { templateOf, untouched } from "./import.ts";
import type { Made } from "./order.ts";
import { sectionProblems, turnProblems } from "./stands.ts";
import { readyWeb } from "./webblock.ts";

export async function pptx(
  deck: Deck,
  view: Cut,
  langs: readonly string[],
  say: (line: string) => void,
  output?: string,
  assetDirs: readonly string[] = [],
): Promise<Made[]> {
  const { root, home } = deck,
    outs = langs.map(lang => {
      const own = exportName(home, deck.config, view.file, lang, ".pptx");
      if (output === undefined) keepIn(home, [own]);
      else outTo(home, output);
      return outputOf(output, join(home, own));
    });
  outs.forEach(checkOutput);
  const ahead = [
      ...(await readyWeb(deck)),
      ...sectionProblems(deck, view),
      ...turnProblems(deck, langs),
    ],
    template = deck.config.pptx.template && templateOf(root, deck.config.pptx.template);
  for (const m of ahead) say("转 PPTX 时注意，" + m);
  const asIs = template ? untouched(deck, template) : [];
  return langs.map((lang, k) => {
    const { doc, held } = flatten(deck, lang, view);
    if (template) {
      doc.template = template;
      const layouts = doc.layouts as Record<string, Raw>;
      for (const name of asIs) layouts[name]!.as_is = true;
    }
    const file = outs[k]!.path,
      { bytes, warnings } = renderDocument(
        validateDocument(markBaselines(doc) as JsonObject),
        root,
        assetDirs,
        root,
      );
    writeOutput(outs[k]!, applyBaselines(bytes));
    const panels = doc.panels as JsonObject[],
      memos = panels.filter(p => p.memo).length,
      ours = memos
        ? carriesNotes(basename(file))
        : oursInside(deck.config.versions, everyLayer(held));
    say(`已转好 ${file}：${panels.length} 页（${lang}）`);
    say(`版本：${versionName(view.id, view.name)}`);
    if (ours) say(memos ? `讲稿：${memos} 页放进了备注。${ours}` : `注意，${ours}`);
    for (const m of warnings) say("转 PPTX 时注意，" + m);
    return { file, ours, warnings: [...ahead, ...warnings] };
  });
}
