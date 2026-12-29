import { ENTER_NAMES, readEnter, readStep } from "../pptx/animation.ts";
import { blockType } from "../pptx/schema.ts";
import { plainText } from "../pptx/text.ts";
import {
  blockWhere,
  DECK_FILE,
  type Deck,
  type Json,
  layersOf,
  type Page,
  type Raw,
} from "./deck.ts";

export const TRANSITIONS = ["fade", "push", "morph"] as const;
const MOTION = ["step", "enter", "build"] as const;
const TEXT_SHAPES = new Set([
  "rect",
  "circle",
  "ellipse",
  "trapezoid",
  "chevron",
  "home_plate",
  "arrow",
  "arc",
  "barc",
  "pie",
  "preset",
]);

const quote = (v: Json | undefined) => (v === undefined ? "没写" : JSON.stringify(v));
const named = (v: Json | undefined) =>
  typeof v === "string" && (TRANSITIONS as readonly string[]).includes(v);

export function transitionOf(deck: Deck, page: Page): string | null {
  const own = page.raw.transition ?? deck.raw.transition;
  return named(own) ? (own as string) : null;
}

export function still(block: Raw): Raw {
  const { step: _, enter: __, build: ___, ...rest } = block;
  return Array.isArray(rest.group) ? { ...rest, group: (rest.group as Raw[]).map(still) } : rest;
}

function twin(page: Page, lang: string, id: Json | undefined): Raw | undefined {
  return page.sides.get(lang)?.blocks.find(b => b.id === id);
}

export function moving(deck: Deck, page: Page, lang: string, blocks: readonly Raw[]): Raw[] {
  const order = [lang, ...deck.langs.filter(l => l !== lang)];
  return blocks.map(block => {
    const shared = MOTION.flatMap(key => {
      const value = order.map(l => twin(page, l, block.id)?.[key]).find(v => v !== undefined);
      return value === undefined ? [] : [[key, value] as const];
    });
    return shared.length ? { ...still(block), ...Object.fromEntries(shared) } : still(block);
  });
}

export function textOf(block: Raw): string | null {
  const kind = blockType(block);
  if (kind !== "tbox" && (kind === null || !TEXT_SHAPES.has(kind))) return null;
  return plainText((kind === "preset" ? block.text : block[kind]) ?? null);
}

const hasText = (block: Raw) => blockType(block) === "tbox" || !!textOf(block);

function blockProblems(block: Raw, where: string): string[] {
  const out: string[] = [];
  if (block.step !== undefined && readStep(block.step) === null)
    out.push(`${where}：step 要写正整数（第几下出来），如 1、2、3，现在是 ${quote(block.step)}`);
  if (block.enter !== undefined && readEnter(block.enter) === null)
    out.push(`${where}：enter 写了 ${quote(block.enter)}，可以写 ${ENTER_NAMES.join("、")}`);
  if (block.build !== undefined && block.build !== "paragraph")
    out.push(`${where}：build 写了 ${quote(block.build)}，只能写 "paragraph"（一段一下）`);
  else if (block.build !== undefined && !hasText(block))
    out.push(
      `${where}：build 只能写在有字的块上（tbox，或带字的形状），这块是 ${blockType(block) ?? "不认识的块"}`,
    );
  if (block.step === undefined && (block.enter !== undefined || block.build !== undefined))
    out.push(
      `${where}：写了 ${block.enter !== undefined ? "enter" : "build"} 没写 step，这块一开始就在`,
    );
  return out;
}

function nested(
  blocks: readonly Raw[],
  where: (id: string | null) => string,
  why: string,
): string[] {
  return blocks.flatMap(b => {
    const own = MOTION.some(key => b[key] !== undefined)
      ? [`${where(typeof b.id === "string" ? b.id : null)}：${why}`]
      : [];
    return [
      ...own,
      ...(Array.isArray(b.group)
        ? nested(
            b.group as Raw[],
            where,
            "group 里的块不能单独出来：step、enter 写在 group 上；一段一下（build）在 group 里做不了，把这块拿出 group 再写",
          )
        : []),
    ];
  });
}

export function motionProblems(deck: Deck): string[] {
  const out: string[] = [];
  const transition = (v: Json | undefined, where: string) => {
    if (v !== undefined && v !== "none" && !named(v))
      out.push(
        `${where} 的 transition 写了 ${quote(v)}，可以写 ${[...TRANSITIONS, "none"].join("、")}`,
      );
  };
  transition(deck.raw.transition, DECK_FILE);
  for (const [where, layer] of layersOf(deck)) {
    const why = `${layer === deck.master ? "母版" : "版式"}里的块不做逐项出现，删掉 step、enter、build`;
    for (const [lang, blocks] of layer.blocks)
      out.push(...nested(blocks, blockWhere(where, lang), why));
  }
  for (const page of deck.pages) {
    const file = `pages/${page.file}`;
    transition(page.raw.transition, file);
    for (const [lang, side] of page.sides) {
      const where = blockWhere(file, lang);
      for (const block of side.blocks) {
        out.push(...blockProblems(block, where(block.id)));
        if (Array.isArray(block.group))
          out.push(
            ...nested(
              block.group as Raw[],
              where,
              "group 里的块不能单独出来：step、enter 写在 group 上；一段一下（build）在 group 里做不了，把这块拿出 group 再写",
            ),
          );
      }
    }
    const ids = new Set([...page.sides.values()].flatMap(side => side.blocks.map(b => b.id)));
    for (const id of ids) {
      for (const key of MOTION) {
        const values = [...page.sides].flatMap(([lang, side]) => {
          const value = side.blocks.find(b => b.id === id)?.[key];
          return value === undefined ? [] : [[lang, JSON.stringify(value)] as const];
        });
        if (new Set(values.map(([, v]) => v)).size > 1)
          out.push(
            `${file} 的块 ${id}：几种语言的 ${key} 不一样（${values.map(([l, v]) => `${l} 是 ${v}`).join("，")}），同一块在各种语言里一起出来，写成一样，或者只写在一种语言里`,
          );
      }
    }
  }
  return out;
}
