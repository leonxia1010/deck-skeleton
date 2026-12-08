import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const TOKENS_FILE = "tokens.css";

export function tokensText(root: string): string | null {
  const path = join(root, TOKENS_FILE);
  return existsSync(path) ? readFileSync(path, "utf8").replace(/\r\n?/g, "\n") : null;
}
