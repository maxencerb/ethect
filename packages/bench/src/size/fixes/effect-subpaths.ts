/**
 * The fix measured in `results/FINDINGS-size.md` for esbuild: every `import { A, B as C, type D }
 * from "effect"` of a source tree becomes one namespace import per module,
 * `import * as A from "effect/A"`. esbuild makes an object of a namespace imported by name
 * from the barrel, with every export of the module in it; imported from its own path, it keeps
 * the members a program reads. rolldown gives the same bytes either way.
 *
 *   vpx src/size/fixes/effect-subpaths.ts <tree>/packages/core/src
 *
 * Rewrites the files in place: run it on a worktree, then `vp pack` there and
 * `vpx src/size/compare.ts --core=<tree>/packages/core`.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** What `effect` exports that is no module: its functions come from `effect/Function`. */
const functions = new Set(["identity", "flow", "pipe", "absurd", "cast", "hole", "flip"]);

const IMPORT = /import (type )?\{([^}]*)\} from "effect";/g;

const rewrite = (_: string, allTypes: string | undefined, list: string): string =>
  list
    .split(",")
    .map((each) => each.trim())
    .filter((each) => each.length > 0)
    .map((each) => {
      const type = allTypes !== undefined || each.startsWith("type ");
      const [name, local = name] = each
        .replace(/^type /, "")
        .split(/\s+as\s+/)
        .map((part) => part.trim()) as [string, string?];
      const keyword = type ? "import type" : "import";
      return functions.has(name)
        ? `${keyword} { ${name === local ? name : `${name} as ${local}`} } from "effect/Function";`
        : `${keyword} * as ${local} from "effect/${name}";`;
    })
    .join("\n");

const files = (dir: string): Array<string> =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });

const root = process.argv[2];
if (root === undefined) {
  console.error("usage: vpx src/size/fixes/effect-subpaths.ts <tree>/packages/core/src");
  process.exit(1);
}
let changed = 0;
for (const file of files(root)) {
  const source = readFileSync(file, "utf8");
  const output = source.replace(IMPORT, rewrite);
  if (output !== source) {
    writeFileSync(file, output);
    changed++;
  }
}
console.log(`${changed} files rewritten`);
