import { describe, expect, test } from "bun:test";
import type { Item } from "../../src/forge/fitted.ts";
import type { Change } from "../../src/forge/history.ts";
import { brought, landingName, mixed, reordered } from "../../src/forge/merge.ts";
import type { Shelf } from "../../src/forge/shelf.ts";
import {
  countingIn,
  type Decision,
  landsIn,
  type Place,
  replacedBy,
  rowsOf,
  sideOf,
  type Src,
} from "../../src/forge/standing.ts";

type Held = Record<string, string>;
type Kind = "page" | "layout" | "style" | "theme";
type Case = readonly [name: string, got: unknown, want: unknown];

const shelfOf = (files: Held): Shelf => ({
  root: "/",
  has: path => Object.keys(files).some(own => own.toLowerCase() === path.toLowerCase()),
  read: () => new Uint8Array(),
  stamp: () => "",
  strays: () => false,
});
const page = (said: string) => JSON.stringify({ zh: { title: said, blocks: [] } });

const USER: Partial<Record<Kind, string>> = {
  layout: JSON.stringify({ layout: "same", zh: { blocks: [] } }),
  style: JSON.stringify({ zh: { blocks: [{ id: "a", tbox: "", st: "@same" }] } }),
};
function deckOf(kind: Kind, held: Held, used = false): Src {
  const own =
    kind === "layout" ? { layouts: layers(held) } : kind === "style" ? { styles: held } : {};
  return {
    texts: {
      "deck.json": "{}",
      "deck.forge": JSON.stringify({
        langs: ["zh"],
        st: kind === "theme" ? held.same : "",
        ...own,
      }),
      ...(kind === "page"
        ? Object.fromEntries(
            Object.entries(held).map(([name, said], k) => [
              `pages/0${k + 1}-${name}.forge`,
              page(said),
            ]),
          )
        : {}),
      ...(used ? { "pages/01-user.forge": USER[kind]! } : {}),
    },
    files: new Map(),
    shelf: shelfOf({}),
  };
}
const layers = (held: Held) =>
  Object.fromEntries(
    Object.entries(held).map(([name, said]) => [name, { zh: [{ id: "a", tbox: said }] }]),
  );
const itemOf = (kind: Kind): Item => (kind === "theme" ? "theme" : `${kind}/same`);
const markOf = (kind: Kind, said: string | null) =>
  said === null ? null : (sideOf(deckOf(kind, { same: said })).marks.get(itemOf(kind)) ?? null);

class Story {
  private place = 0;
  private readonly told: Change[] = [];
  private used = false;

  constructor(private readonly kind: Kind = "page") {}

  needed(): this {
    this.used = true;
    return this;
  }

  snapshot(): number {
    return ++this.place;
  }
  private entry(op: Change["op"], file: string, more: Partial<Change>): this {
    this.told.push({
      id: `c${this.told.length}`,
      ts: "2026-12-28T07:00:00Z",
      by: "",
      op,
      file,
      lang: "",
      block: "",
      steps: [],
      ...more,
    });
    return this;
  }
  private take(from: string, file: string, take: Partial<NonNullable<Change["take"]>>): this {
    return this.entry("take", file, {
      take: {
        from,
        by: "小王",
        item: itemOf(this.kind),
        how: "changed",
        side: "theirs",
        theirs: null,
        kept: null,
        patch: { touches: [], cuts: [] },
        ...take,
      },
    });
  }
  took(from: string, theirs: string | null, mine: string | null, as = "same"): this {
    return this.take(from, this.kind === "page" ? `pages/01-${as}.forge` : "deck.forge", {
      theirs: markOf(this.kind, theirs),
      mine: markOf(this.kind, mine),
      kept: `s${this.snapshot()}`,
    });
  }
  keptMine(from: string, theirs: string | null, as: string | null = "same"): this {
    return this.take(from, as === null ? "deck.forge" : `pages/01-${as}.forge`, {
      side: "mine",
      theirs: markOf(this.kind, theirs),
      kept: this.place ? `s${this.place}` : null,
    });
  }
  brought(from: string, theirs: string, mine: string): this {
    return this.take(from, "pages/01-new.forge", {
      item: "page/new",
      kept: `s${this.snapshot()}`,
      with: [
        {
          item: itemOf(this.kind),
          theirs: markOf(this.kind, theirs)!,
          mine: markOf(this.kind, mine)!,
        },
      ],
    });
  }
  backTo(place: number | null, page?: string): this {
    this.snapshot();
    return this.entry("restore", "deck.forge", {
      restore: {
        id: place === null ? "gone" : `s${place}`,
        ts: "",
        ...(page ? { page } : {}),
        patch: { touches: [], cuts: [] },
      },
    });
  }
  back(order: readonly number[]): this {
    this.told.splice(0, this.told.length, ...order.map(k => this.told[k]!));
    return this;
  }
  row(b: string | null, t: string | null, m: string | Held | null, chain = ["p1"]): string {
    const own = (said: string | null): Held => (said === null ? {} : { same: said }),
      line = new Map(Array.from({ length: this.place }, (_, k) => [`s${k + 1}`, k + 1]));
    const found = rowsOf(
      {
        base: sideOf(deckOf(this.kind, own(b))),
        theirs: sideOf(deckOf(this.kind, own(t), this.used)),
        mine: sideOf(deckOf(this.kind, typeof m === "object" && m !== null ? m : own(m))),
        counting: countingIn(this.told, line, chain),
      },
      "小王",
    ).find(row => row.item === itemOf(this.kind));
    return found ? `${found.state}, ${found.side ?? found.how}` : "none";
  }
}

function table(title: string, cases: readonly Case[]): void {
  test(title, () => {
    const got = cases.map(([name, now]) => [name, now]);
    expect(got).toEqual(cases.map(([name, , want]) => [name, want]));
  });
}
const story = (kind?: Kind) => new Story(kind);

describe("一样东西现在算什么：没有、他改了、两边都改了、定过了", () => {
  table("一份改动，头一次看", [
    ["只有他改了", story().row("b", "t1", "b"), "open, changed"],
    ["只有我改了", story().row("b", "b", "m1"), "none"],
    ["两边都改了", story().row("b", "t1", "m1"), "both, changed"],
    ["两边改成了一样的", story().row("b", "x", "x"), "none"],
    ["他删了，我没动", story().row("b", null, "b"), "open, dropped"],
    ["他删了，我改了", story().row("b", null, "m1"), "both, dropped"],
    ["我删了，他改了", story().row("b", "t1", null), "both, added"],
    ["我删了，他没动", story().row("b", "b", null), "none"],
    ["两边都删了", story().row("b", null, null), "none"],
    ["他加的页，我没有", story().row(null, "x", null), "open, added"],
    ["我加的页，他那边没有这一项", story().row(null, null, "y"), "none"],
    ["两边各加了一页，名字一样、内容不一样", story().row(null, "x", "y"), "open, added"],
    ["两边各加了一个同名版式", story("layout").row(null, "x", "y"), "both, changed"],
    ["他加的页和我已有的某一页一模一样", story().row(null, "x", { same: "y", other: "x" }), "none"],
  ]);

  const took = () => story().took("p1", "t1", "t1L"),
    left = () => story().keptMine("p1", "t1"),
    p2 = ["p1", "p2"],
    p3 = ["p1", "p2", "p3"];
  table("收过或答过以后，同一份拷贝再发回来", [
    ["收了，同一份再看", took().row("b", "t1", "t1L"), "settled, theirs"],
    ["收了以后我又改，同一份再看", took().row("b", "t1", "m2"), "settled, theirs"],
    ["第二次发回，他又改，我没动", took().row("b", "t2", "t1L", p2), "open, changed"],
    ["第二次发回，他又改，我也改了", took().row("b", "t2", "m2", p2), "both, changed"],
    ["第二次发回，他没再动", took().row("b", "t1", "t1L", p2), "settled, theirs"],
    ["留了我的，第二次他没再动", left().row("b", "t1", "m1", p2), "settled, mine"],
    ["留了我的，第二次他又改", left().row("b", "t2", "m1", p2), "both, changed"],
    ["没收（我没改过），第二次他又改", left().row("b", "t2", "b", p2), "open, changed"],
    ["收了以后他退回原样，我又改了", took().row("b", "b", "m2", p2), "both, changed"],
    ["收了以后他退回原样，我没动", took().row("b", "b", "t1L", p2), "open, changed"],
    [
      "收了他删的页，同一份再看",
      story().took("p1", null, null).row("b", null, null),
      "settled, theirs",
    ],
    ["撤掉收稿以后", story().row("b", "t1", "b"), "open, changed"],
    [
      "三份连着来，每份都收，他每次都改",
      took().took("p2", "t2", "t2L").row("b", "t3", "t2L", p3),
      "open, changed",
    ],
    ["三份连着来，中间那份没看", took().row("b", "t3", "t1L", p3), "open, changed"],
  ]);

  const heldOf = (id: string, ...after: string[]) => ({
      id,
      header: { after, ts: `2026-12-28T0${after.length}:00:00Z`, base: "b1", by: "小王" },
    }),
    but = (held: ReturnType<typeof heldOf>, header: { base?: string; by?: string }) => ({
      ...held,
      header: { ...held.header, ...header },
    });
  table("几位同事，或一份拷贝被复制成两份", [
    [
      "收了甲的，乙也改了同一页",
      story().took("pa", "t1", "t1L").row("b", "u1", "t1L", ["pb"]),
      "both, changed",
    ],
    [
      "拷贝发过一次以后被复制成两份，另一份接着改",
      took().took("p2", "t2", "t2L").row("b", "t2x", "t2L", ["p1", "p2x"]),
      "both, changed",
    ],
    ["拷贝还没发就被复制成两份", took().row("b", "v1", "t1L", ["q1"]), "both, changed"],
    [
      "更早的一份：同一份拷贝后来又发过",
      replacedBy("p1", [heldOf("p1"), heldOf("p2", "p1"), heldOf("p3", "p1", "p2")])?.id,
      "p3",
    ],
    ["最新的一份照常列", replacedBy("p2", [heldOf("p1"), heldOf("p2", "p1")]), null],
    [
      "另一位同事的那份不受影响",
      replacedBy("q1", [heldOf("p1"), heldOf("p2", "p1"), heldOf("q1")]),
      null,
    ],
    [
      "复制出来的两份各发各的，谁也不盖谁",
      replacedBy("p2x", [heldOf("p2", "p1"), heldOf("p2x", "p1")]),
      null,
    ],
    [
      "写着接在后面，发的人不一样：不盖",
      replacedBy("p1", [heldOf("p1"), but(heldOf("p2", "p1"), { by: "小陈" })]),
      null,
    ],
    [
      "写着接在后面，不是从同一份开始改的：不盖",
      replacedBy("p1", [heldOf("p1"), but(heldOf("p2", "p1"), { base: "b2" })]),
      null,
    ],
  ]);

  const added = (as = "x") => story().took("p1", "x", "xL", as),
    refused = () => story().keptMine("p1", "x", null);
  table("他加的页", [
    ["收了他加的页，第二次他又改", added().row(null, "x2", { x: "xL" }, p2), "open, changed"],
    ["收了他加的页，我删了，他又改", added().row(null, "x2", {}, p2), "both, added"],
    [
      "他加的页落地时改了名，之后两边都改",
      added("x-2").row(null, "x2", { same: "y", "x-2": "m9" }, p2),
      "both, changed",
    ],
    ["没收他加的页，第二次他又改", refused().row(null, "x2", {}, p2), "open, added"],
    [
      "没收他加的页，我正好有一页同名的别的页，第二次他又改",
      refused().row(null, "x2", { same: "y" }, p2),
      "open, added",
    ],
    ["没收他加的页，第二次他没再动", refused().row(null, "x", { same: "y" }, p2), "settled, mine"],
  ]);

  const early = (): [Story, number] => {
    const told = story(),
      before = told.snapshot();
    return [told.took("p1", "t1", "t1L"), before];
  };
  const wentBack = (chain?: string[]) => {
    const [told, before] = early();
    return told.backTo(before).row("b", "t1", "b", chain);
  };
  const between = () => {
    const told = took(),
      at = told.snapshot();
    return told.took("p2", "t2", "t2L").backTo(at);
  };
  const afterwards = () => {
    const told = took();
    return told.backTo(told.snapshot());
  };
  const answered = () => {
    const told = story(),
      at = told.snapshot();
    return told.keptMine("p1", "t1").backTo(at);
  };
  const unkept = () => {
    const told = left();
    return told.backTo(told.snapshot());
  };
  table("收了以后又退回存档", [
    ["整份退回到收稿之前留的那一份", took().backTo(1).row("b", "t1", "b"), "open, changed"],
    ["整份退回到更早的存档", wentBack(), "open, changed"],
    ["整份退回到更早的存档，第二次发回他没再动", wentBack(p2), "open, changed"],
    ["收了他加的页，整份退回到收之前", added().backTo(1).row(null, "x", {}, p2), "open, added"],
    ["只把别的页退回到收之前", took().backTo(1, "other").row("b", "t1", "t1L"), "settled, theirs"],
    ["只把这一页退回到收之前", took().backTo(1, "same").row("b", "t1", "b"), "open, changed"],
    ["退回到收稿之后留的存档", afterwards().row("b", "t1", "t1L"), "settled, theirs"],
    ["收了两次，退回到两次中间的存档", between().row("b", "t2", "t1L", p2), "open, changed"],
    ["答了「不收」，之后整份退回到答之前的存档", answered().row("b", "t1", "b"), "open, changed"],
    ["答「不收」时稿子还没有任何存档", unkept().row("b", "t1", "b"), "settled, mine"],
    ["退回的那份存档已经不在存档线上", took().backTo(null).row("b", "t1", "b"), "open, changed"],
    [
      "版式是收进来的，之后只退回了一页",
      story("layout").took("p1", "L", "Lm").backTo(1, "x").row(null, "L", "Lm"),
      "settled, theirs",
    ],
  ]);

  const first = () => left().took("p2", "t2", "t2L"),
    second = () => took().keptMine("p2", "t2");
  table("决定的先后", [
    ["先答了第一份，再收了第二份", first().row("b", "t2", "t2L", p2), "settled, theirs"],
    [
      "同上，第一份那条被撤掉又重做，排到了后面",
      first().back([1, 0]).row("b", "t2", "t2L", p2),
      "settled, theirs",
    ],
    ["同上，第三份他没再动", first().back([1, 0]).row("b", "t2", "t2L", p3), "settled, theirs"],
    [
      "收了第一份，第二份留我的，第一份那条撤掉又重做",
      second().back([1, 0]).row("b", "t2", "t1L", p2),
      "settled, mine",
    ],
    [
      "同一份里先收，再改主意留我的",
      took().keptMine("p1", "t1").row("b", "t1", "t1L"),
      "settled, mine",
    ],
    [
      "同一份里先留我的，再改主意收",
      left().took("p1", "t1", "t1L").row("b", "t1", "t1L"),
      "settled, theirs",
    ],
  ]);

  const layout = () => story("layout").brought("p1", "L", "Lm");
  table("跟着一页进来的版式和样式", [
    ["版式跟着一页进来，之后他没改：不用再问，也不列", layout().row(null, "L", "Lm"), "none"],
    ["第二次他改了版式", layout().row(null, "L2", "Lm", p2), "open, changed"],
    ["我改了它，他也改了", layout().row(null, "L2", "Lx", p2), "both, changed"],
    [
      "他加了一个版式，他有一页在用，那一页还没收",
      story("layout").needed().row(null, "L", null),
      "none",
    ],
    ["他加了一个样式，他有一页在用", story("style").needed().row(null, "s", null), "none"],
    ["他加了一个版式，他哪儿都没用", story("layout").row(null, "L", null), "open, added"],
    ["他加了一个样式，他哪儿都没用", story("style").row(null, "s", null), "open, added"],
    [
      "他加了一个版式，哪儿都没用，没收，第二次他没再动",
      story("layout").keptMine("p1", "L").row(null, "L", null, p2),
      "settled, mine",
    ],
    ["我删了一个版式，他改了它", story("layout").row("b", "L2", null), "both, added"],
    ["样式跟着一页进来，主题那一行不受影响", story("theme").row("th", "th", "th"), "none"],
    [
      "样式跟着一页进来，之后他改了这个样式",
      story("style").brought("p1", "s1", "s1").row(null, "s2", "s1", p2),
      "open, changed",
    ],
  ]);

  const name = (own: string, inBase: boolean, here: string[], used: string[], earlier: string[]) =>
    landingName({ own, inBase, here, used, earlier });
  table("新页落地用什么名字", [
    ["头一次收他加的页，名字这里没用过", name("x", false, [], [], []), "x"],
    ["头一次收，名字这里正在用或以前用过", name("x", false, [], ["x"], []), "x-2"],
    ["收过、撤掉、再收", name("x", false, [], ["x"], ["x"]), "x"],
    ["上次落地叫 x-2，撤掉再收", name("x", false, ["x"], ["x", "x-2"], ["x-2"]), "x-2"],
    [
      "上次落地的名字现在被别的页占了",
      name("x", false, ["x", "x-2"], ["x", "x-2"], ["x-2"]),
      "x-3",
    ],
    ["我删掉的页、他改了，用他的", name("quote", true, [], ["quote"], []), "quote"],
    [
      "同上，原来的名字现在被我手写的新页占了",
      name("quote", true, ["quote"], ["quote"], []),
      "quote-2",
    ],
    ["名字只差大小写也算同一个", name("Quote", false, ["quote"], ["quote"], []), "Quote-2"],
  ]);
});

describe("他加的页落在哪一节", () => {
  const places = (said: string) =>
    said.split(" ").map((one): [string, string | null] => {
      const [name, section = null] = one.split("/") as [string, string?];
      return [name, section];
    });
  const written = (said: string) => {
    const all = places(said);
    return all.map(([name, section], k): [string, string | null] => [
      name,
      section === (all[k - 1]?.[1] ?? null) ? null : section,
    ]);
  };
  const lands = (his: string, mine: string, page: string) => {
    const { after, keys } = landsIn(places(his), places(mine), page),
      at = after === null ? 0 : places(mine).findIndex(([name]) => name === after) + 1;
    let now: string | null = null;
    return written(mine)
      .toSpliced(at, 0, [page, null])
      .map(([name, key]) => {
        now = (keys.has(name) ? keys.get(name)! : key) ?? now;
        return now === null ? name : `${name}/${now}`;
      })
      .join(" ");
  };
  const B = "A/S1 B/S1 C/S1";
  table("只要不改我任何一页的节，就进他给的那一节", [
    ["新的一节在最后", lands(`${B} X/附录 Y/附录`, B, "X"), `${B} X/附录`],
    ["同一节的第二页", lands(`${B} X/附录 Y/附录`, `${B} X/附录`, "Y"), `${B} X/附录 Y/附录`],
    ["倒过来先收后一页", lands(`${B} X/附录 Y/附录`, `${B} Y/附录`, "X"), `${B} X/附录 Y/附录`],
    [
      "落在我一节的中间",
      lands("A/S1 X/附录 B/S1 C/S1", `${B} D/S1`, "X"),
      "A/S1 X/S1 B/S1 C/S1 D/S1",
    ],
    ["加在第二节的开头", lands("A/S1 X/S2 B/S2", "A/S1 B/S2", "X"), "A/S1 X/S2 B/S2"],
    ["夹在两节中间的新一节", lands("A/S1 X/附录 B/S2", "A/S1 B/S2", "X"), "A/S1 X/附录 B/S2"],
    ["他没分节，我后来分了", lands("A X B C", "A/S1 B/S1 C/S2", "X"), "A/S1 X/S1 B/S1 C/S2"],
    ["他分了节，我没分，新页在最前", lands("X/前言 A/正文 B/正文", "A B", "X"), "X A B"],
    ["加在第一节之前，不进任何一节", lands("X A/S1 B/S1", "A/S1 B/S1", "X"), "X A/S1 B/S1"],
  ]);
});

describe("他的文件落在哪儿", () => {
  const L = "assets/logo.svg",
    L2 = "assets/logo-2.svg",
    L3 = "assets/logo-3.svg";
  type Last = Record<string, { mine: string; blob: string }>;
  const bring = (his: Held, mine: Held, busy: string[] = [], last: Last = {}, base: Held = {}) => {
    const { files, at } = brought(
      Object.entries(his).map(([path, id]) => ({ entry: path, files: [[path, id]] })),
      { files: new Map(Object.entries(mine)), shelf: shelfOf(mine) },
      new Set(busy),
      new Map(Object.entries(last)),
      new Map(Object.entries(base)),
    );
    return [{ ...mine, ...Object.fromEntries(files) }, Object.fromEntries(at)];
  };
  table("头一次收", [
    ["我没有这个文件：进来", bring({ [L]: "T" }, {}), [{ [L]: "T" }, { [L]: L }]],
    [
      "两边一样：不动",
      bring({ [L]: "B" }, { [L]: "B" }, [L], {}, { [L]: "B" }),
      [{ [L]: "B" }, { [L]: L }],
    ],
    [
      "他换了图，我没动过，只有这一页用：就地换掉",
      bring({ [L]: "T" }, { [L]: "B" }, [], {}, { [L]: "B" }),
      [{ [L]: "T" }, { [L]: L }],
    ],
    [
      "他换了图，我别的页也在用：他的另存",
      bring({ [L]: "T" }, { [L]: "B" }, [L], {}, { [L]: "B" }),
      [{ [L]: "B", [L2]: "T" }, { [L]: L2 }],
    ],
    [
      "他换了图，我也换了：另存",
      bring({ [L]: "T" }, { [L]: "M" }, [], {}, { [L]: "B" }),
      [{ [L]: "M", [L2]: "T" }, { [L]: L2 }],
    ],
    [
      "已经有一个内容相同的 logo-2.svg：直接用它",
      bring({ [L]: "T" }, { [L]: "B", [L2]: "T" }, [L], {}, { [L]: "B" }),
      [{ [L]: "B", [L2]: "T" }, { [L]: L2 }],
    ],
    [
      "logo-2.svg 被别的内容占了：存成 logo-3.svg",
      bring({ [L]: "T" }, { [L]: "B", [L2]: "X" }, [L], {}, { [L]: "B" }),
      [{ [L]: "B", [L2]: "X", [L3]: "T" }, { [L]: L3 }],
    ],
  ]);
  const last = { [L]: { mine: L2, blob: "T" } },
    mine = { [L]: "B", [L2]: "T" },
    base = { [L]: "B" };
  table("同一份拷贝第二次发回", [
    [
      "上次存成了 logo-2.svg，这次他又换了：就地换",
      bring({ [L]: "T2" }, mine, [L], last, base),
      [{ [L]: "B", [L2]: "T2" }, { [L]: L2 }],
    ],
    ["这次他没再换：不动", bring({ [L]: "T" }, mine, [L], last, base), [mine, { [L]: L2 }]],
    [
      "我自己改过 logo-2.svg，他也又换了：另存成 logo-3.svg",
      bring({ [L]: "T2" }, { [L]: "B", [L2]: "M" }, [L], last, base),
      [{ [L]: "B", [L2]: "M", [L3]: "T2" }, { [L]: L3 }],
    ],
    [
      "我别的页后来也用了 logo-2.svg，他又换了：另存",
      bring({ [L]: "T2" }, mine, [L, L2], last, base),
      [{ ...mine, [L3]: "T2" }, { [L]: L3 }],
    ],
    [
      "我把 logo-2.svg 删了：按原来的名字再进来",
      bring({ [L]: "T2" }, { [L]: "B" }, [L], last, base),
      [{ [L]: "B", [L2]: "T2" }, { [L]: L2 }],
    ],
  ]);
  const Big = "assets/Logo.svg";
  table("只差大小写的文件名", [
    [
      "内容一样：当成同一个文件",
      bring({ [Big]: "B" }, { [L]: "B" }, [L]),
      [{ [L]: "B" }, { [Big]: L }],
    ],
    [
      "内容不一样，我别的页在用：他的另存，我的不被盖掉",
      bring({ [Big]: "T" }, { [L]: "B" }, [L]),
      [{ [L]: "B", "assets/Logo-2.svg": "T" }, { [Big]: "assets/Logo-2.svg" }],
    ],
  ]);
  const variants = (his: Record<number, string>, own: Record<number, string>, were: number[]) => {
    const numbered = (held: Record<number, string>) =>
      new Map(Object.entries(held).map(([n, said]) => [Number(n), said]));
    return Object.fromEntries(mixed(numbered(his), numbered(own), new Set(were)));
  };
  table("方案", [
    [
      "底稿就有的方案 2，他改了",
      variants({ 1: "t1", 2: "t2" }, { 1: "b1", 2: "b2" }, [1, 2]),
      { 1: "t1", 2: "t2" },
    ],
    ["底稿就有的方案 2，他删了", variants({ 1: "t1" }, { 1: "b1", 2: "b2" }, [1, 2]), { 1: "t1" }],
    [
      "我后加了方案 2，他也加了方案 2",
      variants({ 1: "t1", 2: "t2" }, { 1: "b1", 2: "m2" }, [1]),
      { 1: "t1", 2: "t2", 3: "m2" },
    ],
    [
      "第二次发回，他又改了方案 2",
      variants({ 1: "t1", 2: "t2b" }, { 1: "t1", 2: "t2", 3: "m2" }, [1, 2]),
      { 1: "t1", 2: "t2b", 3: "m2" },
    ],
    [
      "第二次发回，他把方案 2 删了",
      variants({ 1: "t1" }, { 1: "t1", 2: "t2", 3: "m2" }, [1, 2]),
      { 1: "t1", 3: "m2" },
    ],
    [
      "第二次发回，他加了方案 3，撞上我的 3",
      variants({ 1: "t1", 2: "t2", 3: "t3" }, { 1: "t1", 2: "t2", 3: "m2" }, [1, 2]),
      { 1: "t1", 2: "t2", 3: "t3", 4: "m2" },
    ],
  ]);
});

describe("顺序和分节", () => {
  type Side = "theirs" | "mine";
  const L = (said: string) =>
    said.split(" ").map((one): Place => {
      const [name, section = null] = one.split("/") as [string, string?];
      return [name, section];
    });
  const said = (all: readonly Place[]) =>
    all.map(([name, section]) => (section === null ? name : `${name}/${section}`)).join(" ");
  const keyed = (all: readonly Place[]) =>
    all.map(([name, section], k): Place => [
      name,
      section === (all[k - 1]?.[1] ?? null) ? null : section,
    ]);
  const read = (all: readonly Place[]) => {
    let now: string | null = null;
    return all.map(([name, key]): Place => [name, (now = key ?? now)]);
  };
  const deck = (list: string): Src => ({
    texts: {
      "deck.json": "{}",
      "deck.forge": JSON.stringify({ langs: ["zh"] }),
      ...Object.fromEntries(
        keyed(L(list)).map(([name, section], k) => [
          `pages/0${k + 1}-${name}.forge`,
          JSON.stringify({ ...(section ? { section } : {}), zh: { title: name, blocks: [] } }),
        ]),
      ),
    },
    files: new Map(),
    shelf: shelfOf({}),
  });
  const decision = (item: Item, side: Side, file: string, more: Partial<Decision>): Decision => ({
    from: "p1",
    by: "小王",
    item,
    how: "changed",
    side,
    theirs: "t",
    mine: "m",
    kept: null,
    patch: { touches: [], cuts: [] },
    file,
    alone: true,
    ...more,
  });
  const land = (his: string, mine: string, page: string): [string, Decision] => {
    const { after, theirs, mine: here, keys } = landsIn(L(his), L(mine), page),
      own = keyed(L(mine)),
      at = after === null ? 0 : own.findIndex(([name]) => name === after) + 1;
    const next = own
      .toSpliced(at, 0, [page, null])
      .map(([name, key]): Place => [name, keys.has(name) ? keys.get(name)! : key]);
    return [
      said(read(next)),
      decision(`page/${page}`, "theirs", `pages/01-${page}.forge`, {
        how: "added",
        placed: { after, theirs, mine: here },
      }),
    ];
  };
  const both = (a: string, b: string): [string, string | null][] => {
    const names = new Set(L(b).map(([name]) => name));
    return L(a).flatMap(([name, section]) => (names.has(name) ? [[name, section]] : []));
  };
  const taken = (his: string, mine: string) => said(reordered(both(his, mine), L(mine)));
  const answer = (his: string, mine: string, side: Side): [string, Decision] => {
    const after = side === "mine" ? mine : taken(his, mine);
    return [
      after,
      decision("order", side, "deck.forge", {
        order: {
          theirs: both(his, mine),
          ...(side === "mine" ? {} : { mine: both(after, his) }),
        },
      }),
    ];
  };
  const row = (base: string, his: string, mine: string, decisions: readonly Decision[] = []) => {
    const found = rowsOf(
      {
        base: sideOf(deck(base)),
        theirs: sideOf(deck(his)),
        mine: sideOf(deck(mine)),
        counting: decisions,
      },
      "小王",
    ).find(({ item }) => item === "order");
    return found ? `${found.state}, ${found.side ?? found.how}` : "none";
  };
  const B = "A/S1 B/S1 C/S1",
    OPEN = "open, changed",
    BOTH = "both, changed",
    THEIRS = "settled, theirs";

  const tail = `${B} X/附录 Y/附录`,
    [x1, dx1] = land(tail, B, "X"),
    [xy, dy1] = land(tail, x1, "Y"),
    [y1, ey1] = land(tail, B, "Y"),
    [yx, ex1] = land(tail, y1, "X");
  const inside = "A/S1 X/附录 B/S1 C/S1",
    own = `${B} D/S1`,
    [mid, dMid] = land(inside, own, "X"),
    [midTaken, oMid] = answer(inside, mid, "theirs");
  const lead = "A/S1 X/S2 B/S2",
    [led, dLed] = land(lead, "A/S1 B/S2", "X"),
    between = "A/S1 X/附录 B/S2",
    [plain, dPlain] = land("A X B C", "A/S1 B/S1 C/S2", "X"),
    front = "X/前言 A/正文 B/正文",
    [fore, dFore] = land(front, "A B", "X");
  table("他加的页落在哪一节", [
    ["他在最后加了一节两页，还没收：这一行没有", row(B, tail, B), "none"],
    ["先收 X：落在最后，后面没有我的页，节名带得过来", x1, `${B} X/附录`],
    ["再收 Y：跟着 X 进同一节", xy, tail],
    ["两页都收了：这一行没有", row(B, tail, xy, [dx1, dy1]), "none"],
    ["倒过来先收 Y 再收 X：结果一样", yx, tail],
    ["倒过来收：这一行没有", row(B, tail, yx, [ey1, ex1]), "none"],
    [
      "新页落在我一节的中间，带节名会把我后面的页也划进去：并进我的节",
      mid,
      "A/S1 X/S1 B/S1 C/S1 D/S1",
    ],
    ["同上：「分节」这一行出现，他改了", row(own, inside, mid, [dMid]), OPEN],
    [
      "同上，收了这一行：他那一节进来了，我自己的 D 跟着前面的页",
      midTaken,
      "A/S1 X/附录 B/S1 C/S1 D/S1",
    ],
    ["同上，收了以后再看：收了", row(own, inside, midTaken, [dMid, oMid]), THEIRS],
    ["他把新页加在第二节的开头：进第二节，不进前一页的节", led, lead],
    ["同上：这一行没有", row("A/S1 B/S2", lead, led, [dLed]), "none"],
    ["新的一节夹在我两节中间：带得过来", land(between, "A/S1 B/S2", "X")[0], between],
    ["他的稿子没分节，我后来分了节：新页进我的节", plain, "A/S1 X/S1 B/S1 C/S2"],
    ["同上：不算他改了分节", row("A B C", "A X B C", plain, [dPlain]), "none"],
    [
      "同上，而且他调了顺序：两边都改了（他调顺序，我分节）",
      row("A B C", "B A X C", plain, [dPlain]),
      BOTH,
    ],
    ["他给整份稿子分了节，新页在最前面，我的稿子没分节：新页不带节", fore, "X A B"],
    ["同上：「分节」这一行出现", row("A B", front, fore, [dFore]), OPEN],
    ["同上，收了这一行", taken(front, fore), front],
    [
      "他把新页加在第一节之前：落在最前面，不进任何一节",
      land("X A/S1 B/S1", "A/S1 B/S1", "X")[0],
      "X A/S1 B/S1",
    ],
  ]);

  table("第二次发回", [
    ["他把收过的两页挪到最前面", row(B, `X/附录 Y/附录 ${B}`, xy, [dx1, dy1]), OPEN],
    ["他给收过的那一节改了名", row(B, `${B} X/备查 Y/备查`, xy, [dx1, dy1]), OPEN],
    ["他没再动顺序和分节", row(B, tail, xy, [dx1, dy1]), "none"],
  ]);

  const swapped = "B/S1 A/S1 C/S1";
  table("顺序", [
    ["他调了顺序，我没动", row(B, swapped, B), OPEN],
    ["他调了顺序，我加了一页自己的", row(B, swapped, "A/S1 O/S1 B/S1 C/S1"), OPEN],
    ["两边都调了顺序", row(B, swapped, "A/S1 C/S1 B/S1"), BOTH],
    ["两边调成一样", row(B, swapped, swapped), "none"],
    ["只有我调了", row(B, B, swapped), "none"],
    ["他只给一节改了名", row(B, "A/第一部分 B/第一部分 C/第一部分", B), OPEN],
    ["他删了一页，别的没动", row(B, "A/S1 C/S1", B), "none"],
    ["他删的正好是一节开头那页", row("A/S1 B/S2 C/S2", "A/S1 C/S2", "A/S1 B/S2 C/S2"), "none"],
    ["我删了一页，他调了别的页的顺序", row("A B C D", "B A C D", "A B D"), OPEN],
  ]);

  const four = "A B C D",
    [his4, d4] = answer("B A C D", four, "theirs"),
    [, kept3] = answer("B A C", "A C B", "mine"),
    [, kept0] = answer("B A C", "A B C", "mine"),
    [early, oEarly] = answer(inside, B, "theirs"),
    [late, dLate] = land(inside, early, "X"),
    [apart, oApart] = answer(between, "A/S1 B/S2", "theirs"),
    [apartX, dApart] = land(between, apart, "X");
  table("答过以后", [
    ["收了他的顺序，之后我删了一页", row(four, "B A C D", "B A D", [d4]), THEIRS],
    ["收了他的顺序，之后我自己又调了，他没再动", row(four, "B A C D", four, [d4]), THEIRS],
    ["收了他的顺序，之后两边都又调了", row(four, "B A D C", four, [d4]), BOTH],
    ["收了他的顺序，之后只有他又调了", row(four, "B A D C", his4, [d4]), OPEN],
    ["留了我的顺序，他没再动", row("A B C", "B A C", "A C B", [kept3]), "settled, mine"],
    ["留了我的顺序，他又调了", row("A B C", "C B A", "A C B", [kept3]), BOTH],
    ["没收他的顺序（我没调过），他又调了", row("A B C", "C B A", "A B C", [kept0]), OPEN],
    [
      "先收了顺序和分节（那时新页 X 还没收），后来才收 X，X 并进了我的节：这一行重新出现",
      row(B, inside, late, [oEarly, dLate]),
      OPEN,
    ],
    [
      "同上，X 落地时节名带得过来：还是收了",
      row("A/S1 B/S2", between, apartX, [oApart, dApart]),
      THEIRS,
    ],
  ]);

  table("收了这一行，稿子变成什么样", [
    ["我自己的页跟着它前面那一页走", taken(swapped, "A/S1 O/S1 B/S1 C/S1"), "B/S1 A/S1 O/S1 C/S1"],
    ["我自己的页排在最前面的，留在最前面", taken("B A C", "O A B C"), "O B A C"],
    [
      "照他的节名；我自己开的节留着",
      taken("A/一 B/二 C/二", "A/S1 B/S1 O/备用 C/S1"),
      "A/一 B/二 O/备用 C/二",
    ],
    [
      "我自己的页没有自己开节，就跟着前一页的节",
      taken("A/S1 X/附录 B/S1", "A/S1 X/S1 D/S1 B/S1"),
      "A/S1 X/附录 D/附录 B/S1",
    ],
  ]);
});
