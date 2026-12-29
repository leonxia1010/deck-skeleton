import type { Json, Raw } from "./deck.ts";
import { raw } from "./shape.ts";

export type ReviewState = Raw;
export type Replies = Readonly<Record<string, Json>>;

const BY_AI = "AI",
  LAST = "9";

const listIn = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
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
  const { all, pages } = state;
  return {
    ...state,
    ...(Array.isArray(all) && { all: told(all) }),
    ...(raw.fits(pages) && {
      pages: Object.fromEntries(
        Object.entries(pages).map(([name, page]) => [
          name,
          raw.fits(page) && Array.isArray(page.marks) ? { ...page, marks: told(page.marks) } : page,
        ]),
      ),
    }),
  };
}
