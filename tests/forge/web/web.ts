import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateDocument } from "../../../src/pptx/parser.ts";
import type { JsonObject } from "../../../src/pptx/schema.ts";
import { renderDeckHtml } from "../../../src/forge/web/render.ts";

export type Found = { attrs: Record<string, string>; text: string };

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  char => char.charCodeAt(0),
);

export function deck(blocks: readonly JsonObject[], extra: JsonObject = {}) {
  const dir = mkdtempSync(join(tmpdir(), "forge-web-"));
  writeFileSync(join(dir, "dot.png"), PNG);
  const document = validateDocument({
    schema_version: "forge.v1",
    margin: [0, 0, 0, 0],
    panels: [{ blocks }],
    ...extra,
  });
  return renderDeckHtml(document, { baseDir: dir, pages: ["01-cover"], lang: "zh" });
}

function decode(text: string): string {
  return text
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

export function select(html: string, selector: string): Found[] {
  const found: Found[] = [];
  const open: Found[] = [];
  new HTMLRewriter()
    .on(selector, {
      element(element) {
        const item = {
          attrs: Object.fromEntries(
            [...element.attributes].map(([name, value]) => [name, decode(value)]),
          ),
          text: "",
        };
        found.push(item);
        if (!element.canHaveContent || element.selfClosing) return;
        open.push(item);
        element.onEndTag(() => void open.splice(open.indexOf(item), 1));
      },
      text(chunk) {
        for (const item of open) item.text += chunk.text;
      },
    })
    .transform(html);
  return found;
}

export function style(found: Found): Record<string, string> {
  return Object.fromEntries(
    (found.attrs.style ?? "")
      .split(";")
      .filter(Boolean)
      .map(rule => [rule.slice(0, rule.indexOf(":")), rule.slice(rule.indexOf(":") + 1)]),
  );
}

export function only(
  blocks: readonly JsonObject[],
  selector: string,
  extra: JsonObject = {},
): Found[] {
  return select(deck(blocks, extra).sections[0]!, selector);
}
