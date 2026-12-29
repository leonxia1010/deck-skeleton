import { readFileSync } from "node:fs";
import { getSystemErrorMessage } from "node:util";
import { gunzipSync } from "node:zlib";
import { strerror } from "../oserror.ts";
import {
  type Document,
  ForgeError,
  isObject,
  type Json,
  type JsonObject,
  parseDocument,
} from "./schema.ts";

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function readForge(path: string): JsonObject {
  let raw: Uint8Array;
  try {
    raw = readFileSync(path);
  } catch (error) {
    const { errno } = error as NodeJS.ErrnoException;
    throw new ForgeError(
      `cannot read ${path}: ${strerror(error as NodeJS.ErrnoException) ?? (errno === undefined ? reason(error) : getSystemErrorMessage(errno))}`,
    );
  }
  if (raw[0] === 0x1f && raw[1] === 0x8b) {
    try {
      raw = gunzipSync(raw);
    } catch (error) {
      throw new ForgeError(`${path} is not valid gzip: ${reason(error)}`);
    }
  }
  let data: Json;
  try {
    data = JSON.parse(utf8.decode(raw));
  } catch (error) {
    throw new ForgeError(`${path} is not valid JSON: ${reason(error)}`);
  }
  if (!isObject(data)) throw new ForgeError(`${path}: the top level must be a JSON object`);
  return data;
}

export function mergeDocuments(documents: readonly JsonObject[]): JsonObject {
  if (!documents.length) throw new ForgeError("no input file given");
  const panels = documents.flatMap((document, index) => {
    const own = document.panels;
    if (!Array.isArray(own))
      throw new ForgeError(`input #${index + 1}: \`panels\` is missing or not a list`);
    return own;
  });
  return { ...documents[0], panels };
}

export function validateDocument(raw: JsonObject): Document {
  const document = parseDocument(raw);
  if (document.master) checkBlocks(document.master.blocks, "master/blocks");
  for (const [name, layout] of Object.entries(document.layouts))
    checkBlocks(layout.blocks, `layouts/${name}/blocks`);
  document.panels.forEach((panel, index) => checkBlocks(panel.blocks, `panels/${index}/blocks`));
  return document;
}

function checkBlocks(blocks: readonly Json[], where: string): void {
  blocks.forEach((block, index) => {
    const here = `${where}/${index}`;
    if (!isObject(block)) throw new ForgeError(`${here}: a block must be a JSON object`);
    const children = block.group;
    if (children !== undefined && children !== null) {
      if (!Array.isArray(children)) throw new ForgeError(`${here}/group: must be a list of blocks`);
      checkBlocks(children, `${here}/group`);
    }
    const template = block.block;
    if (template !== undefined && template !== null) checkBlocks([template], `${here}/block`);
  });
}

export function loadDocument(paths: readonly string[]): { document: Document; raw: JsonObject } {
  const raw = mergeDocuments(paths.map(readForge));
  return { document: validateDocument(raw), raw };
}
