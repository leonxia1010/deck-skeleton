const MOST_SHOWN = 80;

const escaped = (said: string, hidden: RegExp) =>
  said.replace(hidden, c => `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`);

export const oneLine = (said: string): string => escaped(said, /\p{Cc}/gu);
export const manyLines = (said: string): string => escaped(said, /[^\P{Cc}\n\t]/gu);
export const shown = (said: string): string =>
  oneLine(said.slice(0, MOST_SHOWN)) + (said.length > MOST_SHOWN ? "…" : "");
