import { isDeepStrictEqual } from "node:util";
import { OOXML_DEFAULT_MARGIN } from "./context.ts";
import type { Json, JsonObject } from "./schema.ts";

const DEFAULTS: JsonObject = {
  alignment: "left",
  space_before: 0,
  space_after: 0,
  v_alignment: "top",
  margin: OOXML_DEFAULT_MARGIN,
};
const OF_RUNS = ["st", "char_spacing"] as const;
const LIFTED = [...OF_RUNS, "alignment", "line_spacing"] as const;
const SPACED = ["space_before", "space_after"] as const;

const without = (node: JsonObject, keys: readonly string[]): JsonObject =>
  Object.fromEntries(Object.entries(node).filter(([key]) => !keys.includes(key)));
const picked = (node: JsonObject, keys: readonly string[]): JsonObject =>
  Object.fromEntries(keys.map(key => [key, node[key]!]));
const told = (node: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries(node).filter(([key, value]) => !isDeepStrictEqual(value, DEFAULTS[key])),
  );

function joined(runs: readonly JsonObject[]): JsonObject[] {
  return runs.reduce<JsonObject[]>((out, run) => {
    const last = out.at(-1);
    if (
      last &&
      run.field === undefined &&
      isDeepStrictEqual(without(last, ["text"]), without(run, ["text"]))
    )
      return [...out.slice(0, -1), { ...last, text: `${last.text}${run.text}` }];
    return [...out, run];
  }, []);
}

function paragraph(given: JsonObject): JsonObject {
  const runs = given.runs as JsonObject[];
  const rest = without(told(given), ["runs", "st"]);
  if (!runs.length) return { text: "", st: given.st!, ...rest };
  const shared = OF_RUNS.filter(
    key => runs[0]![key] !== undefined && runs.every(run => run[key] === runs[0]![key]),
  );
  const parts = joined(runs.map(run => without(run, shared)));
  const [only] = parts;
  const plain =
    parts.length === 1 &&
    Object.keys(only!).length === 1 &&
    only!.text !== undefined &&
    !String(only!.text).includes("\n");
  return {
    ...(plain ? { text: only!.text! } : { runs: parts }),
    ...picked(runs[0]!, shared),
    ...rest,
  };
}

export function tidyText(
  given: readonly JsonObject[],
  edges: boolean,
): Readonly<{ content: Json; props: JsonObject }> {
  const paragraphs = given.map(paragraph);
  const [first] = paragraphs;
  const lifted = [...LIFTED, ...(edges ? SPACED : [])].filter(
    key => first![key] !== undefined && paragraphs.every(item => item[key] === first![key]),
  );
  const rest = paragraphs.map(item => without(item, lifted));
  const plain = rest.every(item => Object.keys(item).length === 1 && item.text !== undefined);
  return {
    content: plain ? rest.map(item => item.text).join("\n") : rest.length === 1 ? rest[0]! : rest,
    props: picked(first!, lifted),
  };
}

export function tidyProps(props: JsonObject): JsonObject {
  return told(props);
}
