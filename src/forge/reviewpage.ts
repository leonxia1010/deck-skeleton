import { basename, join } from "node:path";
import { outputName } from "../deck/config.ts";
import { checkOutput, outputOf, writeOutput } from "../deck/output.ts";
import { assemble, oursOf, report, skeletonVersion, stampIds } from "./build.ts";
import type { Deck } from "./deck.ts";
import type { Cut } from "./flatten.ts";
import { drop, giveNow, ownRepo } from "./held.ts";
import { numbersRead } from "./kept.ts";
import type { Made } from "./order.ts";
import { senderIn, titleOf } from "./pack.ts";
import { type Header, sha1 } from "./parcel.ts";
import { sectionProblems } from "./stands.ts";

const DOING = "导出能写批注的网页";
const stemOf = ({ home, config }: Deck, cut: string) =>
  outputName(home, config, cut).slice(0, -".html".length);

export async function reviewPage(
  deck: Deck,
  cut: Cut,
  by = "",
  say: (line: string) => void = () => {},
): Promise<Made> {
  const { root } = deck,
    name = `${stemOf(deck, cut.file)}-写批注.html`,
    file = join(deck.home, name),
    out = outputOf(undefined, file);
  checkOutput(out);
  ownRepo(root, DOING, false);
  const header: Header = {
      v: 1,
      kind: "deck",
      ts: new Date().toISOString(),
      by: senderIn(by),
      title: titleOf(deck),
      skeleton: skeletonVersion(root),
      base: null,
      baseBy: "",
      after: [],
    },
    id = sha1(JSON.stringify([header, name, crypto.randomUUID()]));
  const [html, info] = await assemble(deck, cut, undefined, undefined, {
    base: id,
    by: header.by,
    ts: header.ts,
    title: header.title,
    skeleton: header.skeleton,
    file: stemOf(deck, "external"),
  });
  info.warnings.push(...sectionProblems(deck, cut));
  ownRepo(root, DOING);
  stampIds(deck, say);
  giveNow(root, id, {
    header,
    numbers: numbersRead(root),
    comments: {
      v: 2,
      deck: "",
      pages: Object.fromEntries(info.pages.map(page => [page.name, { marks: [] }])),
      all: [],
      choices: {},
    },
  });
  try {
    writeOutput(out, html);
  } catch (e) {
    drop(root, id, "given");
    throw e;
  }
  report(deck, name, html, info, say);
  return {
    file,
    ours: oursOf(deck, name, info),
    warnings: info.warnings,
    told: `把 ${basename(file)} 发给对方，用浏览器打开就能写批注。发回来的文件用 take 收`,
  };
}
