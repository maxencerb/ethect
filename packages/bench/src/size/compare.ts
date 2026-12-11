/**
 * The ethect programs bundled from two builds of `@ethect/core`: the installed one, and the
 * `dist` of another tree, such as a worktree with a fix in it (`vp pack` there first).
 *
 *   vpx src/size/compare.ts --core=<tree>/packages/core [--only=abi,sign] [--bundler=rolldown]
 *
 * The other build is resolved through its `package.json`, as an application resolves it:
 * `--core` is linked as `node_modules/@ethect/core` of a folder made for it beside the tree.
 */
import { linked } from "./link.ts";
import { bundle, type Bundler } from "./bundle.ts";
import { args, programs } from "./programs.ts";

const options = args();
const core = options.get("core");
if (core === undefined) {
  console.error("usage: vpx src/size/compare.ts --core=<tree>/packages/core [--only=…]");
  process.exit(1);
}
const only = options.list("only");
const bundlers = (options.list("bundler") ?? ["rolldown", "esbuild"]) as ReadonlyArray<Bundler>;
const other = { resolveFrom: { "@ethect/core": linked(core) } };

const kB = (bytes: number) =>
  `${bytes < 0 ? "" : bytes > 0 ? "+" : " "}${(bytes / 1000).toFixed(1)}`;

console.log(
  [
    "program".padEnd(26),
    ...bundlers.map((bundler) => `${bundler}: before → after (min, gzip)`.padEnd(46)),
  ].join(""),
);
for (const program of programs()) {
  // ethect, and its variants: `ethect-subpaths`, `ethect-abi`
  if (!program.library.startsWith("ethect")) continue;
  if (only !== undefined && !only.includes(program.name)) continue;
  const cells: Array<string> = [];
  for (const bundler of bundlers) {
    const before = await bundle(bundler, program.file);
    const after = await bundle(bundler, program.file, other);
    cells.push(
      `${(before.min / 1000).toFixed(1)} → ${(after.min / 1000).toFixed(1)} (${kB(after.min - before.min)}, ${kB(after.gzip - before.gzip)} gz)`.padEnd(
        46,
      ),
    );
  }
  const label =
    program.library === "ethect" ? program.name : `${program.name} (${program.library.slice(7)})`;
  console.log(`${label.padEnd(26)}${cells.join("")}`);
}
