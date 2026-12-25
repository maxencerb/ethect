/**
 * What the imports of a program cost it: each library is imported by a fresh `node`, in turns,
 * with what a program that reads a balance and sends needs of it.
 *
 *   vpx src/startup/run.ts [--runs=15]
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { args, here } from "../size/programs.ts";

const targets = {
  ethect: ["@ethect/core", "@ethect/core/chains", "@ethect/core/rpc"],
  effect: ["effect"],
  viem: ["viem", "viem/chains", "viem/accounts"],
  ethers: ["ethers"],
  ox: ["ox"],
} as const;

export interface Import {
  readonly library: keyof typeof targets;
  /** Milliseconds of work: the fastest process, and the one in the middle. */
  readonly best: number;
  readonly median: number;
}

const once = (specifiers: ReadonlyArray<string>): number => {
  const { stdout, stderr, status } = spawnSync(
    process.execPath,
    [join(here, "..", "startup", "import.mjs"), ...specifiers],
    { encoding: "utf8" },
  );
  if (status !== 0) throw new Error(stderr);
  return Number(stdout);
};

export const imports = (runs = 15): ReadonlyArray<Import> => {
  const all = Object.entries(targets).map(([library, specifiers]) => ({
    library: library as Import["library"],
    specifiers,
    taken: [] as Array<number>,
  }));
  // the first turn only fills the cache of the file system
  for (let run = -1; run < runs; run++)
    for (const { specifiers, taken } of all) {
      const ms = once(specifiers);
      if (run >= 0) taken.push(ms);
    }
  return all.map(({ library, taken }) => {
    taken.sort((a, b) => a - b);
    return { library, best: taken[0]!, median: taken[Math.floor(taken.length / 2)]! };
  });
};

if (process.argv[1]?.endsWith("startup/run.ts")) {
  const found = imports(Number(args().get("runs") ?? 15));
  for (const { library, best, median } of found)
    console.log(`${library.padEnd(8)} ${best.toFixed(0)} ms (${median.toFixed(0)})`);
}
