import { readFileSync } from "node:fs";

export function textAt(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    throw e instanceof Error ? Object.assign(e, { path }) : e;
  }
}

export function readText(path: string): string {
  return textAt(path).replace(/\r\n?/g, "\n");
}
