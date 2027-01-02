type Reply = { status: number; body: Record<string, any> };
type Deck = { call: (method: string, path: string, body?: unknown) => Promise<Reply> };
export type Note = { text: string; for?: string[] };
export type Hit = {
  file: string;
  layout?: string;
  page: string;
  lang: string;
  id: string;
  cell: [number, number] | null;
  note: number | null;
  old: string;
  new: string;
  value: unknown;
};
export type Found = { hits: Hit[]; batch: string; what: string };

export async function saveHits(
  deck: Deck,
  { hits, batch, what }: Found,
  by = "",
): Promise<Reply[]> {
  const replies: Reply[] = [];
  const save = async (file: string, edit: (raw: Record<string, any>) => object) => {
    const path = `/api/page?file=${encodeURIComponent(file)}`,
      { rev, raw } = (await deck.call("GET", path)).body;
    replies.push(
      await deck.call("POST", "/api/edit", { file, rev, batch, what, by, ...edit(raw) }),
    );
  };
  for (const { file, layout, lang, id, cell, value } of hits.filter(hit => hit.note === null))
    await save(file, () => ({ op: "text", layout, lang, id, value, ...(cell ? { cell } : {}) }));
  const noted = Map.groupBy(
    hits.filter(hit => hit.note !== null),
    ({ file, lang }) => `${file} ${lang}`,
  );
  for (const mine of noted.values()) {
    const { file, lang } = mine[0]!;
    await save(file, raw => ({
      op: "notes",
      lang,
      value: (raw[lang].notes as Note[])
        .map((note, k) => (mine.find(hit => hit.note === k)?.value as Note | undefined) ?? note)
        .filter(note => note.text.trim()),
    }));
  }
  return replies;
}

export async function replaceAll(
  deck: Deck,
  { by, ...asked }: { find: string; to: string; langs?: string[] | null; by?: string },
): Promise<Reply> {
  const answer = await deck.call("POST", "/api/find", asked);
  if (answer.status !== 200) return answer;
  const { hits, batch } = answer.body as Found,
    replies = await saveHits(deck, answer.body as Found, by);
  return (
    replies.find(reply => reply.status !== 200) ?? {
      status: 200,
      body: { hits, batch, files: [...new Set(replies.map(reply => reply.body.file))] },
    }
  );
}
