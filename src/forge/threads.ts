import type { Json, Raw } from "./deck.ts";
import { list, maybe, number, object, raw, text } from "./shape.ts";

export type ReviewState = Raw;
export type Replies = Readonly<Record<string, Json>>;

const PLACE = object({ e: text, text: maybe(text) });
export const SAID = object({ by: text, ts: text, text });
export const THREAD = object({
  id: text,
  kind: text,
  lang: text,
  quote: maybe(text),
  at: maybe(PLACE),
  area: maybe(raw),
  variant: maybe(number),
  msgs: list(SAID),
});

const BY_AI = "AI",
  LAST = "9";

const listIn = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
const marksIn = (page: Json): Json[] => (raw.fits(page) ? listIn(page.marks) : []);
const pagesIn = ({ pages }: ReviewState): [name: string, page: Json][] =>
  raw.fits(pages) ? Object.entries(pages) : [];
const threadsIn = (state: Json): Raw[] =>
  raw.fits(state)
    ? [...listIn(state.all), ...pagesIn(state).flatMap(([, page]) => marksIn(page))].filter(
        raw.fits,
      )
    : [];
const timeOf = (said: Json) =>
  raw.fits(said) && typeof said.ts === "string" && said.ts ? said.ts : LAST;
const inTime = (a: Json, b: Json) => (timeOf(a) < timeOf(b) ? -1 : timeOf(a) > timeOf(b) ? 1 : 0);

function withReplies(thread: Json, replies: Replies): Json {
  if (!raw.fits(thread) || typeof thread.id !== "string") return thread;
  const said = listIn(replies[thread.id])
    .filter(raw.fits)
    .map(({ ts, text }) => ({ by: BY_AI, ts: ts ?? "", text: String(text ?? "") }));
  return said.length ? { ...thread, msgs: [...listIn(thread.msgs), ...said].sort(inTime) } : thread;
}

export function carried(state: ReviewState, replies: Replies): ReviewState {
  const told = (threads: Json[]) => threads.map(thread => withReplies(thread, replies));
  return {
    ...state,
    ...(Array.isArray(state.all) && { all: told(state.all) }),
    ...(raw.fits(state.pages) && {
      pages: Object.fromEntries(
        pagesIn(state).map(([name, page]) => [
          name,
          raw.fits(page) && Array.isArray(page.marks) ? { ...page, marks: told(page.marks) } : page,
        ]),
      ),
    }),
  };
}

export function arrived(state: ReviewState): { state: ReviewState; torn: boolean } {
  const noted = (threads: Json[]) =>
    threads
      .filter(thread => THREAD.fits(thread) && thread.msgs.length > 0)
      .map(thread => ({ ...(thread as Raw), to: "people" }));
  const whole: ReviewState = {
    v: 2,
    deck: "",
    pages: Object.fromEntries(
      pagesIn(state).map(([name, page]) => [name, { marks: noted(marksIn(page)) }]),
    ),
    all: noted(listIn(state.all)),
    choices: raw.fits(state.choices) ? state.choices : {},
  };
  return { state: whole, torn: threadsIn(state).length > threadsIn(whole).length };
}

export function writtenSince(now: Json, then: Json): number {
  const said = (message: Json | undefined) =>
      raw.fits(message) ? JSON.stringify([message.ts, message.by, message.text]) : "",
    keyOf = ({ id, msgs }: Raw) => JSON.stringify([id, said(listIn(msgs)[0])]),
    had = new Map(
      threadsIn(then).map(thread => [keyOf(thread), new Set(listIn(thread.msgs).map(said))]),
    );
  return threadsIn(now)
    .map(thread => {
      const known = had.get(keyOf(thread));
      return known ? listIn(thread.msgs).filter(message => !known.has(said(message))).length : 1;
    })
    .reduce((sum, count) => sum + count, 0);
}
