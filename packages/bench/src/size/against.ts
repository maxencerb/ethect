/**
 * The programs of ethect bundled from two builds of `@ethect/core`: the installed one, and the
 * `dist` of another tree, such as a worktree with a fix in it (`vp pack` there first).
 *
 *   vpx src/size/against.ts --core=<tree>/packages/core [--only=send,sign-in]
 */
import { bundle } from "./bundle.ts";
import { linked } from "./link.ts";
import { args, programs } from "./programs.ts";

const options = args();
const core = options.get("core");
if (core === undefined) {
  console.error("usage: vpx src/size/against.ts --core=<tree>/packages/core [--only=…]");
  process.exit(1);
}
const only = options.list("only");
const other = { resolveFrom: { "@ethect/core": linked(core) } };
const kB = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`.padStart(9);

console.log(`${"".padEnd(18)}    here     there   there - here, minified and gzipped`);
for (const { job, library, file } of programs()) {
  if (library !== "ethect" || !(only?.includes(job) ?? true)) continue;
  const [here, there] = await Promise.all([
    bundle("rolldown", file),
    bundle("rolldown", file, other),
  ]);
  console.log(
    `${job.padEnd(18)}${kB(here.min)} ${kB(there.min)} ${kB(there.min - here.min)} ${kB(there.gzip - here.gzip)}`,
  );
}
