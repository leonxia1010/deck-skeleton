const MOST_SHOWN = 80;

const escaped = (said: string, hidden: RegExp) =>
  said.replace(hidden, c => {
    const code = c.charCodeAt(0).toString(16);
    return code.length > 2 ? `\\u${code.padStart(4, "0")}` : `\\x${code.padStart(2, "0")}`;
  });

export const caseless = (said: string): string =>
  said.normalize().toLowerCase().toUpperCase().normalize();
export const oneLine = (said: string): string =>
  escaped(said, /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu);
export const manyLines = (said: string): string => escaped(said, /[^\P{Cc}\n\t]/gu);
export const inName = (said: string): string => said.replace(/[/\\:*?"<>|\p{Cc}]/gu, "-");
export const shown = (said: string): string =>
  oneLine(said.slice(0, MOST_SHOWN)) + (said.length > MOST_SHOWN ? "…" : "");
export const everyLine = (said: string): string => said.split("\n").map(oneLine).join("\n");
export const pathShown = (path: string): string => escaped(shown(path), /\p{Bidi_Control}/gu);
