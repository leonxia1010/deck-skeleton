import {
  type ColorMap,
  FACES,
  SCHEME_COLORS,
  type Theme,
  THEME_FONTS,
  type Typefaces,
} from "./theme.ts";

export type Json = null | boolean | number | string | readonly Json[] | JsonObject;
export type JsonObject = { readonly [key: string]: Json };
export type Block = JsonObject;

export const SCHEMA_VERSION = "forge.v1";
export const SCHEMA_VERSIONS = [SCHEMA_VERSION, "krl.v1.4"] as const;

export const BLOCK_TYPES = [
  "tbox",
  "image",
  "table",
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
  "line",
  "lines",
  "path",
  "chart",
  "embedded",
  "group",
  "keep",
] as const;
export const MACRO_TYPES = ["$for", "$grid", "$pyramid", "$connector"] as const;
export const SOURCE_KEY = "$source";

export type BlockType = (typeof BLOCK_TYPES)[number];
export type MacroType = (typeof MACRO_TYPES)[number];

export class ForgeError extends Error {
  override name = "ForgeError";
}

export function blockType(block: Block): MacroType | BlockType | null {
  return [...MACRO_TYPES, ...BLOCK_TYPES].find(name => Object.hasOwn(block, name)) ?? null;
}

export function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type Guide = Readonly<{ orient: "v" | "h"; pos: number }>;
export type Section = Readonly<{ name: string; panels: number }>;
export type { Theme };

export type LayoutRef = string | Readonly<{ name: string; nth: number }>;
export type Layer = Readonly<{
  from: LayoutRef | null;
  color_map: ColorMap | null;
  bg_color: string | null;
  bg_image: string | null;
  master: boolean;
  as_is: boolean;
  blocks: readonly Block[];
}>;

export type Panel = Readonly<{
  title: string | null;
  layout: string | null;
  master: boolean;
  bg_color: string | null;
  bg_image: string | null;
  st: string | null;
  hidden: boolean;
  memo: string | null;
  page_number: string | boolean | null;
  page_start: number | null;
  transition: JsonObject | null;
  blocks: readonly Block[];
  extra: JsonObject;
}>;

export type Document = Readonly<{
  schema_version: (typeof SCHEMA_VERSIONS)[number];
  template: string | null;
  source_mime: string;
  unit: "pt";
  width: number;
  height: number;
  st: string | null;
  margin: readonly number[] | null;
  page_start: number;
  lang: string | null;
  guides: readonly Guide[] | null;
  theme: Theme | null;
  master: Layer | null;
  layouts: Readonly<Record<string, Layer>>;
  panels: readonly Panel[];
  sections: readonly Section[];
  extra: JsonObject;
  given: Readonly<{ width: boolean; height: boolean }>;
}>;

class Invalid extends Error {
  constructor(
    readonly loc: string,
    message: string,
  ) {
    super(message);
  }
}

const RUST_SPACE =
  /^[\t-\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t-\r \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g;
const RUST_FLOAT = /^[+-]?(?:inf|infinity|nan|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/i;
const RUST_INT = /^[+-]?\d+$/;
const I64_MAX = 2 ** 63;
const TRUE_WORDS = new Set(["1", "on", "t", "true", "y", "yes"]);
const FALSE_WORDS = new Set(["0", "off", "f", "false", "n", "no"]);

type Read<T> = (value: Json, loc: string) => T;

function withoutUnderscores(text: string): string | null {
  return text.startsWith("_") || text.endsWith("_") || text.includes("__")
    ? null
    : text.replaceAll("_", "");
}

function rustFloat(text: string): number | null {
  if (!RUST_FLOAT.test(text)) return null;
  const lowered = text.toLowerCase().replace(/^\+/, "");
  if (/^-?inf(inity)?$/.test(lowered)) return lowered.startsWith("-") ? -Infinity : Infinity;
  return lowered.endsWith("nan") ? NaN : Number(text);
}

const text: Read<string> = (value, loc) => {
  if (typeof value !== "string") throw new Invalid(loc, "Input should be a valid string");
  return value;
};

const float: Read<number> = (value, loc) => {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value !== "string") throw new Invalid(loc, "Input should be a valid number");
  const stripped = withoutUnderscores(value);
  const parsed =
    rustFloat(value.replace(RUST_SPACE, "")) ?? (stripped === null ? null : rustFloat(stripped));
  if (parsed === null)
    throw new Invalid(loc, "Input should be a valid number, unable to parse string as a number");
  return parsed;
};

const positive: Read<number> = (value, loc) => {
  const number = float(value, loc);
  if (!(number > 0)) throw new Invalid(loc, "Input should be greater than 0");
  return number;
};

function intFromText(raw: string): number | null {
  const trimmed = raw.replace(RUST_SPACE, "");
  const plain = (candidate: string) => {
    const stripped = withoutUnderscores(candidate);
    const digits = RUST_INT.test(candidate)
      ? candidate
      : stripped !== null && RUST_INT.test(stripped)
        ? stripped
        : null;
    return digits === null ? null : Number(digits) + 0;
  };
  const point = trimmed.indexOf(".");
  return (
    plain(trimmed) ??
    (point >= 0 && /^0+$/.test(trimmed.slice(point + 1)) ? plain(trimmed.slice(0, point)) : null)
  );
}

const int: Read<number> = (value, loc) => {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Invalid(loc, "Input should be a finite number");
    if (!Number.isInteger(value))
      throw new Invalid(
        loc,
        "Input should be a valid integer, got a number with a fractional part",
      );
    if (Math.abs(value) >= I64_MAX)
      throw new Invalid(loc, "Unable to parse input string as an integer, exceeded maximum size");
    return value + 0;
  }
  if (typeof value !== "string") throw new Invalid(loc, "Input should be a valid integer");
  const parsed = intFromText(value);
  if (parsed === null)
    throw new Invalid(loc, "Input should be a valid integer, unable to parse string as an integer");
  return parsed;
};

const bool: Read<boolean> = (value, loc) => {
  if (typeof value === "boolean") return value;
  if (value === 0 || value === 1) return value === 1;
  if (typeof value === "string") {
    const lowered = value.toLowerCase();
    if (TRUE_WORDS.has(lowered)) return true;
    if (FALSE_WORDS.has(lowered)) return false;
  }
  const parsing =
    typeof value === "string" || (typeof value === "number" && Number.isInteger(value));
  throw new Invalid(
    loc,
    parsing
      ? "Input should be a valid boolean, unable to interpret input"
      : "Input should be a valid boolean",
  );
};

const textOrFlag: Read<string | boolean> = (value, loc) => {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (value === 0 || value === 1) return value === 1;
  throw new Invalid(loc, "Input should be a valid string");
};

const object: Read<JsonObject> = (value, loc) => {
  if (!isObject(value)) throw new Invalid(loc, "Input should be a valid dictionary");
  return value;
};

const list: Read<readonly Json[]> = (value, loc) => {
  if (!Array.isArray(value)) throw new Invalid(loc, "Input should be a valid list");
  return value;
};

const listOf =
  <T>(item: Read<T>): Read<readonly T[]> =>
  (value, loc) =>
    list(value, loc).map((entry, index) => item(entry, `${loc}/${index}`));

const optional =
  <T>(read: Read<T>): Read<T | null> =>
  (value, loc) =>
    value === null ? null : read(value, loc);

const literal =
  <const T extends string>(options: readonly T[]): Read<T> =>
  (value, loc) => {
    const found = options.find(option => option === value);
    if (found === undefined) {
      const names = options.map(option => `'${option}'`);
      throw new Invalid(
        loc,
        `Input should be ${names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0]}`,
      );
    }
    return found;
  };

function model(value: Json, loc: string, name: string): JsonObject {
  if (!isObject(value))
    throw new Invalid(loc, `Input should be a valid dictionary or instance of ${name}`);
  return value;
}

function field<T>(
  source: JsonObject,
  key: string,
  loc: string,
  read: Read<T>,
  fallback: T | undefined,
): T {
  const here = loc ? `${loc}/${key}` : key;
  if (!Object.hasOwn(source, key)) {
    if (fallback === undefined) throw new Invalid(here, "Field required");
    return fallback;
  }
  return read(source[key]!, here);
}

function extras(source: JsonObject, declared: readonly string[]): JsonObject {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !declared.includes(key)));
}

const GUIDE_FIELDS = ["orient", "pos"];

const guide: Read<Guide> = (value, loc) => {
  const source = model(value, loc, "Guide");
  const unknown = Object.keys(source).find(key => !GUIDE_FIELDS.includes(key));
  if (unknown !== undefined)
    throw new Invalid(`${loc}/${unknown}`, "Extra inputs are not permitted");
  return {
    orient: field(source, "orient", loc, literal(["v", "h"]), undefined),
    pos: field(source, "pos", loc, float, undefined),
  };
};

const section: Read<Section> = (value, loc) => {
  const source = model(value, loc, "Section");
  return {
    name: field(source, "name", loc, text, undefined),
    panels: field(source, "panels", loc, int, undefined),
  };
};

const THEME_FIELDS = ["colors", "fonts"];
const THEME_RGB = /^#[0-9A-Fa-f]{6}$/;

function named<K extends string, T>(
  given: JsonObject,
  loc: string,
  names: readonly K[],
  read: Read<T>,
): Partial<Record<K, T>> {
  const out: Partial<Record<K, T>> = {};
  for (const [name, value] of Object.entries(given)) {
    const known = names.find(candidate => candidate === name);
    if (known === undefined)
      throw new Invalid(`${loc}/${name}`, `Input should be one of ${names.join(", ")}`);
    out[known] = read(value, `${loc}/${name}`);
  }
  return out;
}

const themeRgb: Read<string> = (value, loc) => {
  if (typeof value !== "string" || !THEME_RGB.test(value))
    throw new Invalid(loc, "Input should be a colour written as #RRGGBB");
  return value.slice(1).toUpperCase();
};

const typeface: Read<string> = (value, loc) => {
  if (typeof value !== "string" || !value.trim())
    throw new Invalid(loc, "Input should be a font name");
  return value;
};

const typefaces: Read<Typefaces> = (value, loc) => named(object(value, loc), loc, FACES, typeface);

const theme: Read<Theme> = (value, loc) => {
  const source = model(value, loc, "Theme");
  const unknown = Object.keys(source).find(key => !THEME_FIELDS.includes(key));
  if (unknown !== undefined)
    throw new Invalid(`${loc}/${unknown}`, "Extra inputs are not permitted");
  const part = <K extends string, T>(key: string, names: readonly K[], read: Read<T>) =>
    named(field(source, key, loc, object, {}), `${loc}/${key}`, names, read);
  return {
    colors: part("colors", SCHEME_COLORS, themeRgb),
    fonts: part("fonts", THEME_FONTS, typefaces),
  };
};

const LAYOUT_REF_FIELDS = ["name", "nth"];

const layoutRef: Read<LayoutRef> = (value, loc) => {
  if (typeof value === "string") return value;
  const source = model(value, loc, "LayoutRef");
  const unknown = Object.keys(source).find(key => !LAYOUT_REF_FIELDS.includes(key));
  if (unknown !== undefined)
    throw new Invalid(`${loc}/${unknown}`, "Extra inputs are not permitted");
  return {
    name: field(source, "name", loc, text, undefined),
    nth: field(source, "nth", loc, int, undefined),
  };
};

const colorMap: Read<ColorMap> = (value, loc) =>
  named(object(value, loc), loc, SCHEME_COLORS, literal(SCHEME_COLORS));

const LAYER_FIELDS = ["from", "color_map", "bg_color", "bg_image", "master", "as_is", "blocks"];

const layer = (value: Json, loc: string, name: string | null = null): Layer => {
  const source = model(value, loc, "Layer");
  const unknown = Object.keys(source).find(key => !LAYER_FIELDS.includes(key));
  if (unknown !== undefined)
    throw new Invalid(`${loc}/${unknown}`, "Extra inputs are not permitted");
  const at = <T>(key: string, read: Read<T>, fallback: T) =>
    field(source, key, loc, read, fallback);
  return {
    from: at("from", optional(layoutRef), name),
    color_map: at("color_map", optional(colorMap), null),
    bg_color: at("bg_color", optional(text), null),
    bg_image: at("bg_image", optional(text), null),
    master: at("master", bool, true),
    as_is: at("as_is", bool, false),
    blocks: at("blocks", listOf(object), []),
  };
};

const layers: Read<Readonly<Record<string, Layer>>> = (value, loc) =>
  Object.fromEntries(
    Object.entries(object(value, loc)).map(([name, entry]) => [
      name,
      layer(entry, `${loc}/${name}`, name),
    ]),
  );

const PANEL_FIELDS = [
  "title",
  "layout",
  "master",
  "bg_color",
  "bg_image",
  "st",
  "hidden",
  "memo",
  "page_number",
  "page_start",
  "transition",
  "blocks",
];

const panel: Read<Panel> = (value, loc) => {
  const source = model(value, loc, "Panel");
  const at = <T>(key: string, read: Read<T>, fallback: T) =>
    field(source, key, loc, read, fallback);
  return {
    title: at("title", optional(text), null),
    layout: at("layout", optional(text), null),
    master: at("master", bool, true),
    bg_color: at("bg_color", optional(text), null),
    bg_image: at("bg_image", optional(text), null),
    st: at("st", optional(text), null),
    hidden: at("hidden", bool, false),
    memo: at("memo", optional(text), null),
    page_number: at("page_number", optional(textOrFlag), null),
    page_start: at("page_start", optional(int), null),
    transition: at("transition", optional(object), null),
    blocks: at("blocks", listOf(object), []),
    extra: extras(source, PANEL_FIELDS),
  };
};

const DOCUMENT_FIELDS = [
  "schema_version",
  "template",
  "source_mime",
  "unit",
  "width",
  "height",
  "st",
  "margin",
  "page_start",
  "lang",
  "guides",
  "theme",
  "master",
  "layouts",
  "panels",
  "sections",
];

export function parseDocument(raw: JsonObject): Document {
  const at = <T>(key: string, read: Read<T>, fallback: T | undefined) =>
    field(raw, key, "", read, fallback);
  try {
    return {
      schema_version: at("schema_version", literal(SCHEMA_VERSIONS), SCHEMA_VERSION),
      template: at("template", optional(text), null),
      source_mime: at("source_mime", text, "pptx"),
      unit: at("unit", literal(["pt"]), "pt"),
      width: at("width", positive, 960),
      height: at("height", positive, 540),
      st: at("st", optional(text), null),
      margin: at("margin", optional(listOf(float)), null),
      page_start: at("page_start", int, 1),
      lang: at("lang", optional(text), null),
      guides: at("guides", optional(listOf(guide)), null),
      theme: at("theme", optional(theme), null),
      master: at("master", optional(layer), null),
      layouts: at("layouts", layers, {}),
      panels: at("panels", listOf(panel), undefined),
      sections: at("sections", listOf(section), []),
      extra: extras(raw, DOCUMENT_FIELDS),
      given: { width: Object.hasOwn(raw, "width"), height: Object.hasOwn(raw, "height") },
    };
  } catch (error) {
    if (error instanceof Invalid)
      throw new ForgeError(`schema validation failed: ${error.loc}: ${error.message}`);
    throw error;
  }
}

export function dumpPanel(panel: Panel): JsonObject {
  const { blocks: _, extra, ...fields } = panel;
  return { ...fields, ...extra };
}

export function dumpDocument(document: Document): JsonObject {
  const {
    panels: _,
    extra,
    given: __,
    theme: ___,
    master: ____,
    layouts: _____,
    ...fields
  } = document;
  return { ...fields, ...extra };
}
