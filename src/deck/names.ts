import { basename } from "node:path";
import { DIGIT } from "./chars.ts";

function stem(fileName: string): string {
  const k = fileName.lastIndexOf(".");
  return k > 0 && k < fileName.length - 1 ? fileName.slice(0, k) : fileName;
}

export function pageName(fileName: string): string {
  return stem(basename(fileName)).replace(new RegExp(`^${DIGIT}+[-_]`, "u"), "");
}
