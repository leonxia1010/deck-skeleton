import { basename } from "node:path";
import { DIGIT } from "./chars.ts";

function stem(fileName: string): string {
  const k = fileName.lastIndexOf(".");
  return k > 0 && k < fileName.length - 1 ? fileName.slice(0, k) : fileName;
}

export function pageName(fileName: string): string {
  return stem(basename(fileName)).replace(new RegExp(`^${DIGIT}+[-_]`, "u"), "");
}

export function splitext(path: string): [string, string] {
  const dot = path.lastIndexOf("."),
    sep = path.lastIndexOf("/");
  if (dot > sep && path.slice(sep + 1, dot).replace(/^\.+/, "") !== "")
    return [path.slice(0, dot), path.slice(dot)];
  return [path, ""];
}

function posixParts(path: string): string[] {
  return path.split("/").filter(p => p && p !== ".");
}

export function posixName(path: string): string {
  return posixParts(path).at(-1) ?? "";
}
