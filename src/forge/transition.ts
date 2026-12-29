import type { Json } from "./deck.ts";
import type { TRANSITIONS } from "./motion.ts";
import { chinese, FOLLOW, recorded, TRANSITIONS as RECORDED } from "./recorded.ts";

export const TRANSITION_NAMES: Readonly<Record<"none" | (typeof TRANSITIONS)[number], string>> =
  chinese(RECORDED);

export const isTransition = (v: Json | undefined): v is keyof typeof TRANSITION_NAMES =>
  typeof v === "string" && Object.hasOwn(TRANSITION_NAMES, v);

export function transitionName(own: Json | undefined): string {
  return own === undefined || own === null
    ? recorded(FOLLOW)
    : isTransition(own)
      ? TRANSITION_NAMES[own]
      : typeof own === "string"
        ? own
        : TRANSITION_NAMES.none;
}
