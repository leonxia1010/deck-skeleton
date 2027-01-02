import type { BunPlugin } from "bun";
import { isBuiltin } from "node:module";
import { join, relative } from "node:path";

const imports = new Bun.Transpiler({ loader: "ts" });
const SRC = join(import.meta.dir, "..");

export const pageOnly: BunPlugin = {
  name: "page-only",
  setup(build) {
    build.onLoad({ filter: /\.[jt]s$/ }, async ({ path }) => {
      const needs = imports
        .scanImports(await Bun.file(path).text())
        .map(found => found.path)
        .filter(name => isBuiltin(name));
      if (needs.length)
        throw new Error(
          `${relative(SRC, path)} 用了 ${needs.join("、")}，浏览器里没有这些模块，它不能打进网页`,
        );
      return undefined;
    });
  },
};
