import { type Paint, parseColor } from "./color.ts";
import { strip, toFloat, truthy } from "./python.ts";
import { ForgeError, type Json } from "./schema.ts";

export const EA_NONE = "";
export const CS_NONE = "";

export type Style = Readonly<{
  font?: string;
  eaFont?: string;
  csFont?: string;
  sizePt?: number;
  color?: Paint;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}>;

type Flag = "bold" | "italic" | "underline" | "strike";
type FontSlot = "font" | "eaFont" | "csFont";

const SIZE = /^(\p{Nd}+(?:\.\p{Nd}+)?)pt$/iu;
const FLAGS: readonly string[] = ["bold", "italic", "underline", "strike"] satisfies Flag[];
const FONT_SLOTS: Readonly<Record<string, FontSlot>> = { lt: "font", ea: "eaFont", cs: "csFont" };
const FONT_PREFIX = /^((?:lt|ea|cs)(?:\+(?:lt|ea|cs))*):/i;

export function mergeStyle(parent: Style, child: Style): Style {
  return { ...parent, ...child };
}

export function parseSt(st: Json | undefined): Style {
  if (!truthy(st)) return {};
  if (typeof st !== "string") throw new ForgeError(`st must be a string, not ${JSON.stringify(st)}`);
  const values: { -readonly [K in keyof Style]: Style[K] } = {};
  for (const token of st.split(",").map(strip)) {
    if (!token) continue;
    const lowered = token.toLowerCase();
    const prefix = FONT_PREFIX.exec(token);
    const size = SIZE.exec(token);
    if (prefix) {
      const slots = new Set(prefix[1]!.toLowerCase().split("+"));
      const name = strip(token.slice(prefix[0].length));
      const cleared = name.toLowerCase() === "none" && !slots.has("lt");
      for (const slot of slots) values[FONT_SLOTS[slot]!] = cleared ? "" : name;
    } else if (size) {
      values.sizePt = toFloat(size[1]!);
    } else if (token.startsWith("#")) {
      values.color = parseColor(token)!;
    } else if (FLAGS.includes(lowered)) {
      values[lowered as Flag] = true;
    } else if (lowered.startsWith("-") && FLAGS.includes(lowered.slice(1))) {
      values[lowered.slice(1) as Flag] = false;
    } else {
      values.font = token;
    }
  }
  return values;
}
