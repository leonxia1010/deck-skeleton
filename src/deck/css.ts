export const cssString = (text: string, quote: "'" | '"' = '"'): string =>
  quote + text.replace(/[\\"'<\p{Cc}]/gu, c => `\\${c.charCodeAt(0).toString(16)} `) + quote;
