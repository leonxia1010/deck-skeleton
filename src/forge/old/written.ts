import type { Act, Acting, Count } from "./carry.ts";
import type { Decls } from "./carriers.ts";
import type { Timing } from "./inpage.ts";
import type { Item } from "./lay.ts";
import { three } from "./parts.ts";

type Name = (item: Item) => string;
export type Script = { id: string; run: number } & Omit<Count, "item">;
export type Written = { rules: string[]; scripts: Script[] };

const said = (props: Decls, end = ""): string =>
  Object.entries(props)
    .map(([name, value]) => `${name}:${value}${value.endsWith("!important") ? "" : end};`)
    .join("");

const secs = (ms: number): string => `${three(ms / 1000)}s`;

const timed = ({ duration, delay, iterations, direction, fill }: Timing, easing: string): string =>
  [
    secs(duration),
    easing,
    secs(delay),
    iterations === null ? "infinite" : String(iterations),
    direction,
    fill,
  ].join(" ");

const percent = (at: number): string => `${three(at * 100)}%`;

function actText(act: Act, name: Name, prefix: string, tag: string): string {
  const id = name(act.item),
    spot = `${prefix}[data-id="${id}"]${act.sub}`,
    end = act.over ? "!important" : "",
    out: string[] = [];
  const runs = act.runs.map((run, k) => ({
    ...run,
    title: `go-${tag}${id}${act.sub.replace(/[^a-z\d]+/g, "-").replace(/-$/, "")}${k ? `-${k + 1}` : ""}`,
  }));
  const steady =
    said(act.still) +
    (act.shifts.length
      ? `transition:${act.shifts.map(s => `${s.property} ${s.duration} ${s.easing} ${s.delay}`).join(",")};`
      : "");
  if (steady) out.push(`${spot}{${steady}}`);
  if (runs.length)
    out.push(
      `@media (prefers-reduced-motion:no-preference){${spot}{${said(act.base, end)}animation:${runs.map(r => `${r.title} ${timed(r.timing, r.easing)}`).join(",")}}}`,
      ...runs.map(
        r =>
          `@keyframes ${r.title}{${r.frames.map(f => `${percent(f.at)}{${said(f.props)}animation-timing-function:${f.easing}}`).join("")}}`,
      ),
    );
  for (const { trigger, own, props } of act.hovers) {
    if (own) {
      out.push(`${spot}:hover{${said(props, end)}}`);
      continue;
    }
    const on = `${prefix}[data-id="${name(trigger)}"]:hover`;
    out.push(
      `${on}${trigger === act.item ? "" : ` [data-id="${id}"]`}${act.sub}{${said(props, end)}}`,
    );
  }
  return out.join("\n");
}

export function sealOf({ acts, counts }: Acting): (item: Item) => string {
  return item =>
    [
      ...acts
        .filter(a => a.item === item || a.hovers.some(h => h.trigger === item))
        .map(a => actText(a, one => (one === item ? "own" : "other"), "", "")),
      ...counts.filter(c => c.item === item).map(({ item: _, ...count }) => JSON.stringify(count)),
    ].join("\n");
}

export const writtenFor = (
  { acts, counts }: Acting,
  name: Name,
  prefix: string,
  tag: string,
): Written => ({
  rules: acts.map(act => actText(act, name, prefix, tag)),
  scripts: counts.map(({ item, ...count }) => ({ id: name(item), ...count })),
});

export function scriptOf(all: ReadonlyMap<string, readonly Script[]>): string {
  const lists = [...all].filter(([, list]) => list.length);
  if (!lists.length) return "";
  const ids = [...new Set(lists.flatMap(([, list]) => list.map(s => s.id)))];
  return ids
    .map(id => {
      const by = Object.fromEntries(
        lists.flatMap(([lang, list]) => {
          const one = list.find(s => s.id === id);
          return one
            ? [
                [
                  lang,
                  {
                    run: one.run,
                    from: one.from,
                    to: one.to,
                    delay: one.timing.delay,
                    duration: one.timing.duration,
                    easing: one.easing,
                  },
                ],
              ]
            : [];
        }),
      );
      return `page.when(${JSON.stringify(id)}, block => {
  const by = ${JSON.stringify(by)},
    own = by[block.closest(".slide").lang];
  if (page.calm || !own) return;
  const number = page.runs(${JSON.stringify(id)})[own.run],
    end = number.textContent,
    clock = number.animate([{}, {}], { delay: own.delay, duration: own.duration, easing: own.easing, fill: "both" });
  const draw = () => {
    if (clock.playState === "finished") {
      number.textContent = end;
      return;
    }
    number.textContent = Math.round(own.from + (own.to - own.from) * clock.effect.getComputedTiming().progress);
    requestAnimationFrame(draw);
  };
  draw();
});`;
    })
    .join("\n");
}
