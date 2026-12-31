type Bits = (string | number)[];
type Held = string | [head: string, inside: Bits];
type Shelf = { files: Held[]; pages: Record<string, Bits> };

const EMBEDDED = /(data:[\w.+-]+\/[\w.+-]+(?:;[\w=-]+)*;base64,)([A-Za-z\d+/]{64,}={0,2})/g,
  WRITTEN = /^data:(text\/|image\/svg\+xml)/;

function textIn(head: string, body: string): string | null {
  if (!WRITTEN.test(head)) return null;
  const text = Buffer.from(body, "base64").toString();
  return text.includes(";base64,") && Buffer.from(text).toString("base64") === body ? text : null;
}

function shelved(web: Readonly<Record<string, string>>): Shelf | null {
  const uses = new Map<string, number>(),
    inside = new Map<string, string>(),
    files: Held[] = [],
    places = new Map<string, number>();
  const count = (text: string): void => {
    for (const [uri, head, body] of text.matchAll(EMBEDDED)) {
      uses.set(uri, (uses.get(uri) ?? 0) + 1);
      if (uses.get(uri)! > 1) continue;
      const own = textIn(head!, body!);
      if (own === null) continue;
      inside.set(uri, own);
      count(own);
    }
  };
  const known = new Map<string, boolean>();
  const apart = (uri: string): boolean => {
    const said =
      known.get(uri) ??
      (uses.get(uri)! > 1 ||
        [...(inside.get(uri)?.matchAll(EMBEDDED) ?? [])].some(([one]) => apart(one)));
    known.set(uri, said);
    return said;
  };
  const cut = (text: string): Bits => {
    const out: Bits = [];
    let from = 0;
    for (const { 0: uri, 1: head, index } of text.matchAll(EMBEDDED)) {
      if (!apart(uri)) continue;
      out.push(text.slice(from, index), placed(uri, head!));
      from = index + uri.length;
    }
    return [...out, text.slice(from)];
  };
  const placed = (uri: string, head: string): number => {
    const known = places.get(uri);
    if (known !== undefined) return known;
    const bits = inside.has(uri) ? cut(inside.get(uri)!) : [];
    places.set(uri, files.length);
    return files.push(bits.length > 1 ? [head, bits] : uri) - 1;
  };
  Object.values(web).forEach(count);
  const pages = Object.fromEntries(Object.entries(web).map(([path, text]) => [path, cut(text)]));
  return files.length ? { files, pages } : null;
}

function forgeShelf({ files, pages }: Shelf): Record<string, string> {
  const CHUNK = 0x8000;
  const encoded = (text: string): string => {
    const bytes = new TextEncoder().encode(text);
    let out = "";
    for (let k = 0; k < bytes.length; k += CHUNK)
      out += String.fromCharCode(...bytes.subarray(k, k + CHUNK));
    return btoa(out);
  };
  const joined = (bits: Bits): string =>
    bits.map(bit => (typeof bit === "number" ? fileAt(bit) : bit)).join("");
  const fileAt = (k: number): string => {
    const held = files[k]!;
    return typeof held === "string" ? held : held[0] + encoded(joined(held[1]));
  };
  const web = {};
  for (const [path, bits] of Object.entries(pages))
    Object.defineProperty(web, path, {
      configurable: true,
      enumerable: true,
      get: () => joined(bits),
      set: (value: string) => {
        Object.defineProperty(web, path, {
          configurable: true,
          enumerable: true,
          writable: true,
          value,
        });
      },
    });
  return web;
}

export const inScript = (value: unknown): string =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

export function webScript(web: Readonly<Record<string, string>>): string {
  if (!Object.keys(web).length) return "";
  const shelf = shelved(web);
  return `window.DECK.web=${shelf ? `(${forgeShelf.toString()})(${inScript(shelf)})` : inScript(web)};`;
}
