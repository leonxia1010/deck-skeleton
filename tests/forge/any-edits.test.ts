import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { cleanUp } from "../harness.ts";
import { ownRepo, Service } from "./service.ts";
import {
  COVERED,
  differing,
  everyKind,
  type Kind,
  LEFT_OUT,
  listed,
  seldom,
  snapshot,
  type Step,
  steps,
  type Turn,
  walk,
} from "./wander.ts";

afterAll(cleanUp);

const RUNS = Number(process.env.ANY_EDITS_RUNS ?? 12),
  SEED = Number(process.env.ANY_EDITS_SEED ?? 1129),
  MOST = 16;

const told = (trace: readonly Turn[]): string =>
  trace
    .map(
      ({ kind, ask, late, status, took, error }, k) =>
        `${k + 1}. ${kind} ${JSON.stringify(ask)}${late ? "（拿旧版本改）" : ""} → ${status} ${took}${error ? ` ${error}` : ""}`,
    )
    .join("\n");

function kept(before: readonly string[], { took, kind }: Turn): string[] {
  if (took === "added") return [...before, kind];
  return took === "dropped" ? before.slice(0, -1) : [...before];
}

async function settled(deck: Service): Promise<Map<string, Buffer>> {
  const { pages } = (await deck.call("GET", "/api/edit")).body;
  expect((await deck.call("GET", `/api/page?file=${pages[0]}`)).status).toBe(200);
  return snapshot(deck.dir);
}

async function allThrough(deck: Service, path: string, times: number): Promise<void> {
  for (let k = 1; k <= times; k++) {
    const { status, body } = await deck.post(path);
    expect([path, k, status, body.error]).toEqual([path, k, 200, undefined]);
  }
  expect([path, "没有了", (await deck.post(path)).status]).toEqual([path, "没有了", 409]);
}

function historyReads(deck: Service): void {
  const file = join(deck.dir, "review/changes.json");
  if (existsSync(file)) JSON.parse(readFileSync(file, "utf8"));
}

async function holds(deck: Service, trace: readonly Turn[], start: Map<string, Buffer>) {
  let list: string[] = [];
  for (const [k, turn] of trace.entries()) {
    const at = `第 ${k + 1} 步`;
    expect([at, turn.status < 500]).toEqual([at, true]);
    if (turn.took === "refused" || turn.took === "nothing")
      expect([at, turn.changed]).toEqual([at, []]);
    list = kept(list, turn);
    expect([at, turn.listed]).toEqual([at, list]);
  }
  expect((await listed(deck)).map(c => c.op)).toEqual(list);
  const end = await settled(deck);
  historyReads(deck);

  await allThrough(deck, "/api/undo", list.length);
  expect(["全撤以后", differing(start, await settled(deck))]).toEqual(["全撤以后", []]);
  historyReads(deck);

  await allThrough(deck, "/api/redo", list.length);
  expect(["全重做以后", differing(end, await settled(deck))]).toEqual(["全重做以后", []]);
  historyReads(deck);
}

async function through(walked: readonly Step[], archived = false): Promise<Turn[]> {
  let trace: Turn[] = [];
  await Service.use(
    async deck => {
      const start = snapshot(deck.dir);
      trace = await walk(deck, walked);
      try {
        await holds(deck, trace, start);
      } catch (e) {
        throw new Error(`${told(trace)}\n${e instanceof Error ? e.message : String(e)}`, {
          cause: e,
        });
      }
    },
    archived ? ownRepo : undefined,
  );
  return trace;
}

test("服务认得的每一种改动，要么会造，要么写明不造", () =>
  Service.use(async deck => {
    const { status, body } = await deck.post("/api/edit", { op: "没有这种改动" }),
      known = /op 只能是 (.+)$/.exec(body.error)?.[1]?.split("、");
    expect([status, known?.toSorted()]).toEqual([400, [...COVERED, ...LEFT_OUT].sort()]);
  }));

test(
  "随便改一串：被拒的什么都没动，全撤回到开头，全重做回到结尾，一个字节不差",
  () =>
    fc.assert(
      fc.asyncProperty(steps(MOST), seldom(3), async (walked, archived) => {
        await through(walked, archived);
      }),
      { numRuns: RUNS, seed: SEED },
    ),
  (RUNS + 200) * 10_000,
);

test.each([
  ["做成", "added", false],
  ["被拒", "refused", true],
] as const)(
  "会造的每一种改动都真的%s过一次，规矩一样",
  async (_, took, wrong) => {
    const kinds = new Set<Kind>();
    for (const walked of everyKind(MOST, wrong))
      for (const turn of await through(walked)) if (turn.took === took) kinds.add(turn.kind);
    expect(COVERED.filter(kind => !kinds.has(kind))).toEqual([]);
  },
  120_000,
);
