import type { Item } from "./lay.ts";
import type { Fate, Read } from "./native.ts";
import type { Node, Seen } from "./seen.ts";
import { sharedTop } from "./native.ts";
import { inside } from "./text.ts";

export type Carried = {
  items: Item[];
  asks: { node: Node; fate: Fate }[];
};

export function carry(seen: Seen, { parts }: Read): Carried {
  const asks: Carried["asks"] = [],
    live = (node: Node) => parts.some(p => p.web && !p.web.shell && inside(node, p.node));
  for (const { q } of seen.motions) {
    const node = seen.nodes[q]!;
    if (node.laid && !live(node)) asks.push({ node, fate: { way: "whole", why: "有动效" } });
  }
  for (const { trigger, subject } of seen.hovers) {
    const node = sharedTop(seen, [trigger, subject]);
    if (node.laid && !live(node))
      asks.push({ node, fate: { way: "whole", why: "鼠标放上去会变" } });
  }
  return { items: [...parts], asks };
}
