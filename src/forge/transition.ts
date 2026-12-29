import type { Json } from "./deck.ts";
import type { TRANSITIONS } from "./motion.ts";

const FOLLOW = "跟整份稿";
export const TRANSITION_NAMES: Record<"none" | (typeof TRANSITIONS)[number], string> = {
  none: "无",
  fade: "淡入",
  push: "推入",
  morph: "平滑",
};

export const isTransition = (v: Json | undefined): v is keyof typeof TRANSITION_NAMES =>
  typeof v === "string" && Object.hasOwn(TRANSITION_NAMES, v);

export function transitionName(own: Json | undefined): string {
  return own === undefined || own === null
    ? FOLLOW
    : isTransition(own)
      ? TRANSITION_NAMES[own]
      : typeof own === "string"
        ? own
        : TRANSITION_NAMES.none;
}
