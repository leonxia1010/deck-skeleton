import type { Element } from "@xmldom/xmldom";
import { ENTERS, filledParagraphs, SIDES } from "./animation.ts";
import { morphClasses } from "./morph.ts";
import { elements, find, findAll, walk } from "./oxml.ts";
import { type Block, blockType, type JsonObject } from "./schema.ts";

type Entrance = Readonly<{
  click: number;
  spid: number;
  paragraphs: readonly number[] | null;
  enter: string | null;
}>;
type Plan = Readonly<{ first: number; count: number; enter: string | null; paragraphs: boolean }>;
type Say = (message: string) => void;
export type Drawn = Readonly<{
  id: number;
  name: string;
  shape: Element;
  blocks: readonly Block[];
}>;

export type Origin = Readonly<{ name: string; kind: string }>;
export type Origins = ReadonlyMap<string, Origin>;

const FORCED = "!!";
const MORPHS = morphClasses();
const TEXTUAL = ["tbox", "rect", "ellipse"] as const;
const KINDS = new Map(Object.entries(ENTERS).map(([kind, preset]) => [preset as number, kind]));
const FROM = new Map(Object.entries(SIDES).map(([side, subtype]) => [subtype as number, side]));
const PLAIN = "fade";
const PUSHED = "l";

const whole = (element: Element, name: string) => Number(element.getAttribute(name));
const effectsIn = (element: Element) =>
  [...walk(element)].filter(
    node =>
      node.localName === "cTn" &&
      !["", "mediacall"].includes(node.getAttribute("presetClass") ?? ""),
  );
const writes = (block: Block) =>
  TEXTUAL.some(key => block[key]) || (block.preset !== undefined && !!block.text);

export function transitionIn(root: Element, say: Say): string | null {
  const node = elements(root).flatMap(child =>
    child.localName === "AlternateContent"
      ? elements(child)
          .slice(0, 1)
          .flatMap(choice => findAll(choice, "p:transition"))
      : child.localName === "transition"
        ? [child]
        : [],
  )[0];
  if (!node) return null;
  if (node.hasAttribute("advTm")) say("到时间自动翻页的设置没搬，要点一下才翻");
  else if (["0", "false"].includes(node.getAttribute("advClick") ?? ""))
    say("点一下不翻页的设置没搬，点了会翻");
  if (find(node, "p:sndAc")) say("翻页的声音没搬");
  const effect = elements(node).find(child => !["sndAc", "extLst"].includes(child.localName ?? ""));
  if (effect?.localName === "push" && (effect.getAttribute("dir") ?? PUSHED) !== PUSHED)
    say("翻页是从别的方向推进来的，搬成了从右边推进来");
  if (effect?.localName === "fade" && ["1", "true"].includes(effect.getAttribute("thruBlk") ?? ""))
    say("翻页先变黑再出来，搬成了直接淡入淡出");
  if (
    effect?.localName === "morph" &&
    !["", "byObject"].includes(effect.getAttribute("option") ?? "")
  )
    say("平滑切换原来是按字词动的，搬成了按整块动");
  return effect?.localName ?? null;
}

export function paired(
  before: readonly Block[],
  now: readonly Block[],
  origins: Origins,
): Readonly<{ blocks: Block[]; left: Origin[]; fresh: Origin[] }> {
  const originOf = (block: Block) => origins.get(String(block.id))!;
  const keyOf = (block: Block) => {
    const { name, kind } = originOf(block);
    return (
      name &&
      [name, MORPHS[blockType(block) ?? ""] ?? "shape", name.startsWith(FORCED) ? "" : kind].join(
        "\n",
      )
    );
  };
  const waiting = new Map<string, Block[]>(),
    met = new Set<Origin>();
  for (const block of before)
    if (keyOf(block)) waiting.set(keyOf(block), [...(waiting.get(keyOf(block)) ?? []), block]);
  const blocks = now.map(block => {
    const partner = waiting.get(keyOf(block))?.shift();
    if (!partner) return block;
    met.add(originOf(partner)).add(originOf(block));
    return {
      ...block,
      id: partner.id!,
      ...(block.group
        ? {
            group: paired(
              partner.group as readonly Block[],
              block.group as readonly Block[],
              origins,
            ).blocks,
          }
        : {}),
    };
  });
  const alone = (side: readonly Block[]) =>
    [...new Set(side.map(originOf))].filter(origin => !met.has(origin));
  return { blocks, left: alone(before), fresh: alone(now) };
}

export function moved(root: Element, drawn: readonly Drawn[], say: Say): Block[] {
  const plans = plansOf(entrances(root, drawn, say), drawn, say);
  const used = [
    ...new Set(
      [...plans.values()].flatMap(({ first, count }) =>
        Array.from({ length: count }, (_, k) => first + k),
      ),
    ),
  ].sort((a, b) => a - b);
  return drawn.flatMap(({ id, blocks }) => {
    const plan = plans.get(id);
    if (!plan) return blocks;
    const motion: JsonObject = {
      step: used.indexOf(plan.first) + 1,
      ...(plan.enter === null ? {} : { enter: plan.enter }),
    };
    return blocks.map(block => ({
      ...block,
      ...motion,
      ...(plan.paragraphs && writes(block) ? { build: "paragraph" } : {}),
    }));
  });
}

function entrances(root: Element, drawn: readonly Drawn[], say: Say): Entrance[] {
  const timing = find(root, "p:timing");
  const nodes = timing ? [...walk(timing)].filter(node => node.localName === "cTn") : [];
  if (
    nodes.some(node => node.getAttribute("nodeType") === "interactiveSeq" && effectsIn(node).length)
  )
    say("点某个形状才动的动画没搬");
  const main = nodes.find(node => node.getAttribute("nodeType") === "mainSeq");
  const list = main && find(main, "p:childTnLst");
  const clicks = (list ? findAll(list, "p:par") : [])
    .map(effectsIn)
    .filter(effects => effects.length);
  const auto =
    clicks[0] && clicks[0][0]!.getAttribute("nodeType") !== "clickEffect" ? clicks.shift()! : [];
  if (auto.length) say("一进页就自己动的动画没搬，这些块一开始就在");
  if (clicks.flat().some(node => node.getAttribute("presetClass") !== "entr"))
    say("强调、退出、沿路径走这几类动画没搬");
  if (clicks.flat().some(node => node.getAttribute("nodeType") === "afterEffect"))
    say("一个接一个自动出来的，搬成了点一下一起出来");
  const known = new Set(drawn.map(({ id }) => id));
  const names = new Map(
    [...walk(root)]
      .filter(node => node.localName === "cNvPr")
      .map(node => [whole(node, "id"), node.getAttribute("name") ?? ""] as const),
  );
  return clicks.flatMap((effects, click) =>
    effects
      .filter(effect => effect.getAttribute("presetClass") === "entr")
      .flatMap((effect): Entrance[] => {
        const target = [...walk(effect)].find(node => node.localName === "spTgt");
        if (!target) return [];
        const spid = whole(target, "spid");
        if (!known.has(spid)) {
          if (names.has(spid))
            say(`「${names.get(spid)}」在组里，组里的块不能单独出来，它的动画没搬`);
          return [];
        }
        const range = [...walk(target)].find(node => node.localName === "pRg");
        const paragraphs = range
          ? Array.from(
              { length: whole(range, "end") - whole(range, "st") + 1 },
              (_, k) => whole(range, "st") + k,
            )
          : null;
        return [{ click, spid, paragraphs, enter: enterOf(effect, names.get(spid) ?? "", say) }];
      }),
  );
}

function enterOf(effect: Element, name: string, say: Say): string | null {
  const kind = KINDS.get(whole(effect, "presetID"));
  if (!kind) {
    say(`「${name}」出来的动画没有对应的，换成了淡入`);
    return null;
  }
  if (kind === PLAIN) return null;
  if (kind !== "fly" && kind !== "wipe") return kind;
  const side = FROM.get(whole(effect, "presetSubtype"));
  if (!side) say(`「${name}」从斜角进来，换成了从下边进来`);
  return `${kind}-${side ?? "bottom"}`;
}

function plansOf(all: readonly Entrance[], drawn: readonly Drawn[], say: Say): Map<number, Plan> {
  const live = [...new Set(all.map(({ click }) => click))];
  const plans = new Map<number, Plan>();
  for (const { id, name, shape, blocks } of drawn) {
    const own = all.filter(({ spid }) => spid === id);
    if (!own.length || !blocks.length) continue;
    const first = live.indexOf(own[0]!.click),
      { enter } = own[0]!;
    const at = new Map<number, number>();
    for (const { click, paragraphs } of own)
      for (const paragraph of paragraphs ?? [])
        if (!at.has(paragraph)) at.set(paragraph, live.indexOf(click));
    const steps = filledParagraphs(shape).map(paragraph => at.get(paragraph));
    const together = !at.size || steps.every(step => step === first);
    const stepped =
      !together &&
      steps.length > 1 &&
      steps.every((step, k) => step === first + k) &&
      blocks.some(writes);
    if (!together && !stepped) say(`「${name}」一段一段出来的次序对不上，搬成了整块一起出来`);
    plans.set(id, { first, count: stepped ? steps.length : 1, enter, paragraphs: stepped });
  }
  return plans;
}
