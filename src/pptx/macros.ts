import { INHERITED_PROPS } from "./context.ts";
import { repr, round, str, strip } from "../python.ts";
import {
  type Block,
  ForgeError,
  isObject,
  type Json,
  type JsonObject,
  MACRO_TYPES,
  SOURCE_KEY,
} from "./schema.ts";

export type Warn = (path: string, message: string) => void;
export type SourcedBlock = Block & { readonly [SOURCE_KEY]: string };

type Slot = readonly [number, number, number, number];
type Arrays = ReadonlyMap<string, readonly Json[]>;

const TOKEN = /\$([A-Za-z_][A-Za-z0-9_]*)/g;
const WHOLE_TOKEN = /^\$([A-Za-z_][A-Za-z0-9_]*)$/;
const NOT_DATA = new Set(["bbox", "margin", "line_ends", "rcorners", "transform"]);
const SHARED: readonly string[] = [...INHERITED_PROPS, "st"];
const LAYOUTS = ["row", "column"];
const BOX_KEYS = new Set(["left", "top", "width", "height"]);

export function expandBlocks(
  blocks: readonly Json[],
  warn: Warn,
  where = "blocks",
): SourcedBlock[] {
  return blocks.flatMap((block, index) => expandOne(block, warn, `${where}/${index}`));
}

function expandOne(block: Json, warn: Warn, here: string): SourcedBlock[] {
  if (!isObject(block)) throw new ForgeError(`${here}: a block must be a JSON object`);
  const macro = MACRO_TYPES.find(name => Object.hasOwn(block, name));
  if (macro === "$for") return expandFor(block, warn, here);
  if (macro !== undefined) {
    warn(here, `macro ${macro} is not supported yet; skipped`);
    return [];
  }
  const group = block.group;
  return [
    {
      ...block,
      [SOURCE_KEY]: here,
      ...(Array.isArray(group) ? { group: expandBlocks(group, warn, `${here}/group`) } : {}),
    },
  ];
}

function expandFor(macro: JsonObject, warn: Warn, here: string): SourcedBlock[] {
  const spec = str(macro.$for!);
  const comma = spec.indexOf(",");
  const source = strip(comma < 0 ? spec : spec.slice(0, comma));
  const layout = strip(comma < 0 ? "" : spec.slice(comma + 1)) || "row";
  if (!source.startsWith("$")) {
    warn(
      here,
      `$for source ${repr(source)} is not supported yet (only \`$array\` sources); skipped`,
    );
    return [];
  }
  const name = source.slice(1);
  const items = Object.hasOwn(macro, name) ? macro[name] : null;
  const template = macro.block;
  const bbox = macro.bbox;
  if (!Array.isArray(items) || !items.length) {
    warn(here, `$for needs a non-empty array named ${repr(name)}; skipped`);
    return [];
  }
  if (!isObject(template)) {
    warn(here, "$for needs a `block` template; skipped");
    return [];
  }
  if (!LAYOUTS.includes(layout)) {
    warn(here, `$for layout ${repr(layout)} is not supported yet (only row and column); skipped`);
    return [];
  }
  if (!isBox(bbox)) {
    warn(here, "$for needs a bbox of four numbers; skipped");
    return [];
  }

  const arrays: Arrays = new Map(
    Object.entries(macro).filter(
      (entry): entry is [string, readonly Json[]] =>
        Array.isArray(entry[1]) && entry[1].length > 0 && !NOT_DATA.has(entry[0]),
    ),
  );
  const generated = slots(bbox, items.length, macro.gap, template, layout === "row").flatMap(
    (slot, index) => {
      const filled = substitute(template, arrays, index) as JsonObject;
      const placed = {
        ...Object.fromEntries(Object.entries(filled).filter(([key]) => !BOX_KEYS.has(key))),
        bbox: slot.map(value => round(value, 4)),
      };
      return expandOne(placed, warn, `${here}/block[${index}]`);
    },
  );
  const shared = Object.fromEntries(
    SHARED.filter(key => Object.hasOwn(macro, key)).map(key => [key, macro[key]!]),
  );
  const fill = shared.fill;
  if (typeof fill === "string" && fill.includes(",")) {
    warn(
      here,
      "splitting a $for gradient fill across items is not supported yet; each item gets the whole gradient",
    );
  }
  return Object.keys(shared).length
    ? [{ group: generated, ...shared, [SOURCE_KEY]: here }]
    : generated;
}

function isNumber(value: Json | undefined): value is number {
  return typeof value === "number";
}

function isBox(value: Json | undefined): value is readonly [number, number, number, number] {
  return Array.isArray(value) && value.length === 4 && value.every(isNumber);
}

function templateSize(template: JsonObject, key: "width" | "height", index: 2 | 3): number | null {
  const own = template[key];
  const value =
    (own === undefined || own === null) && isBox(template.bbox) ? template.bbox[index] : own;
  return isNumber(value) ? value : null;
}

function slots(
  bbox: readonly [number, number, number, number],
  count: number,
  gap: Json | undefined,
  template: JsonObject,
  horizontal: boolean,
): Slot[] {
  const [left, top, width, height] = bbox;
  const [length, across] = horizontal ? [width, height] : [height, width];
  const fixed = templateSize(template, horizontal ? "width" : "height", horizontal ? 2 : 3);
  const cross =
    templateSize(template, horizontal ? "height" : "width", horizontal ? 3 : 2) ?? across;
  const given = isNumber(gap) ? gap : null;
  const size = fixed ?? (length - (given || 0) * (count - 1)) / count;
  const spacing =
    fixed === null
      ? given || 0
      : (given ?? (count > 1 ? (length - count * size) / (count - 1) : 0));
  return Array.from({ length: count }, (_, index) => {
    const start = index * (size + spacing);
    return horizontal ? [left + start, top, size, cross] : [left, top + start, cross, size];
  });
}

function substitute(value: Json, arrays: Arrays, index: number): Json {
  if (typeof value === "string") {
    const whole = WHOLE_TOKEN.exec(value);
    const items = whole ? arrays.get(whole[1]!) : undefined;
    if (items) return items[index % items.length]!;
    return value.replace(TOKEN, (match, name: string) => {
      const source = arrays.get(name);
      return source ? str(source[index % source.length]!) : match;
    });
  }
  if (Array.isArray(value)) return value.map(item => substitute(item, arrays, index));
  if (isObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key.startsWith("$") ? item : substitute(item, arrays, index),
      ]),
    );
  return value;
}
