/**
 * One table: @ethect/core and @ethect/walletconnect beside viem, ethers, ox, and the package people
 * use for a job that has its own. Sizes, then the time of an import, then the speed of each job.
 *
 *   vp run @ethect/bench#compare
 *   vpx src/compare.ts [--rounds=7] [--runs=11] [--saved] [--markdown] [--json=<file>]
 *
 * `--saved` prints the numbers of `results/` again, and measures nothing. `--markdown` writes the
 * tables as `FINDINGS.md` has them. `--json` writes all the numbers, with the versions, in one file.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { args, features, here, jobs, libraries } from "./size/programs.ts";
import { type Row, sizes } from "./size/run.ts";
import { type Speed, speeds, time } from "./speed/run.ts";
import { type Import, imports } from "./startup/run.ts";

const results = join(here, "..", "..", "results");
const options = args();

/** The version of an installed package, read from its `package.json` whatever it exports. */
const versionOf = (name: string): string => {
  const require = createRequire(import.meta.url);
  for (const folder of require.resolve.paths(name) ?? []) {
    try {
      return JSON.parse(readFileSync(join(folder, name, "package.json"), "utf8")).version;
    } catch {
      continue;
    }
  }
  return "?";
};

interface Compared {
  readonly measured: string;
  readonly machine: string;
  readonly versions: Readonly<Record<string, string>>;
  readonly size: ReadonlyArray<Row>;
  readonly import: ReadonlyArray<Import>;
  readonly speed: ReadonlyArray<Speed>;
}

const saved = (): Compared => JSON.parse(readFileSync(join(results, "compare.json"), "utf8"));

const measured = async (): Promise<Compared> => {
  const before = loadavg()[0]!;
  // one kind after the other: a bundler at work would slow down what is timed
  const speed = speeds({ rounds: Number(options.get("rounds") ?? 7) });
  const imported = imports(Number(options.get("runs") ?? 11));
  const size = await sizes();
  return {
    measured: new Date().toISOString(),
    machine: `${cpus()[0]?.model}, ${cpus().length} cores, node ${process.version}, load ${before.toFixed(0)}`,
    versions: Object.fromEntries(
      [
        "@ethect/core",
        "@ethect/walletconnect",
        "effect",
        "viem",
        "ethers",
        "ox",
        "@wagmi/core",
        "siwe",
        "permissionless",
        "@safe-global/protocol-kit",
        "@safe-global/api-kit",
        "@walletconnect/sign-client",
      ].map((name) => [name, versionOf(name)]),
    ),
    size,
    import: imported,
    speed,
  };
};

const all = options.get("saved") === undefined ? await measured() : saved();
if (options.get("saved") === undefined) {
  mkdirSync(results, { recursive: true });
  writeFileSync(join(results, "compare.json"), `${JSON.stringify(all, null, 2)}\n`);
}
const json = options.get("json");
if (json !== undefined) {
  mkdirSync(dirname(json), { recursive: true });
  writeFileSync(json, `${JSON.stringify(all, null, 2)}\n`);
}

/** The first column, then the others: the best of a line is marked. */
const print = (
  head: ReadonlyArray<string>,
  lines: ReadonlyArray<{
    readonly title: string;
    readonly cells: ReadonlyArray<{ readonly text: string; readonly value: number } | undefined>;
    readonly note?: string | undefined;
  }>,
) => {
  const isMarkdown = options.get("markdown") !== undefined;
  const star = isMarkdown ? "\\*" : "*";
  const rows = lines.map(({ title, cells, note }) => {
    const least = Math.min(...cells.map((cell) => cell?.value ?? Infinity));
    const best = (cell: (typeof cells)[number]) =>
      cell === undefined ? "" : `${cell.value === least ? star : ""}${cell.text}`;
    return { title, cells: cells.map(best), note: note ?? "" };
  });
  if (isMarkdown) {
    const line = (cells: ReadonlyArray<string>) => console.log(`| ${cells.join(" | ")} |`);
    line(head);
    line(head.map((_, index) => (index === 0 ? "---" : "---:")));
    for (const { title, cells, note } of rows)
      line([
        title,
        ...cells.map((cell, at) => (at === 5 && note !== "" ? `${cell}, ${note}` : cell)),
      ]);
    return;
  }
  const first = Math.max(...lines.map(({ title }) => title.length), head[0]!.length);
  const row = (title: string, cells: ReadonlyArray<string>, note = "") =>
    console.log(
      `${title.padEnd(first)}${cells.map((cell) => cell.padStart(13)).join("")}  ${note}`.trimEnd(),
    );
  row(head[0]!, head.slice(1));
  for (const { title, cells, note } of rows) row(title, cells, note);
};

const { versions } = all;
console.log(
  Object.entries(versions)
    .map(([name, version]) => `${name} ${version}`)
    .join(", "),
);
console.log(`${all.machine}, ${all.measured.slice(0, 10)}. * is the best of its line.\n`);

print(
  ["Size, kB gzipped", "ethect", "viem small", "viem", "ethers", "ox", "its package"],
  (Object.keys(jobs) as Array<keyof typeof jobs>).map((job) => ({
    title: jobs[job],
    cells: libraries.map((library) => {
      const row = all.size.find((each) => each.job === job && each.library === library);
      return row && { value: row.gzip, text: (row.gzip / 1000).toFixed(1) };
    }),
    note: features[job]?.name,
  })),
);
const own = all.size.filter(({ library }) => library === "ethect");
const effect = own.map(({ packages, min }) => (100 * (packages["effect"] ?? 0)) / min);
console.log(
  `Rolldown, minified, for a browser. Effect is ${Math.min(...effect).toFixed(0)} to ${Math.max(...effect).toFixed(0)}% of what ethect ships: a page that uses Effect has part of it already.\n`,
);

const columns = ["ethect", "viem", "ethers", "ox"] as const;
print(
  ["Work, best round", ...columns],
  [
    {
      title: "import it, in Node",
      cells: columns.map((library) => {
        const found = all.import.find((each) => each.library === library);
        return found && { value: found.best, text: `${found.best.toFixed(0)} ms` };
      }),
    },
    ...all.speed.map(({ title, libraries }) => ({
      title,
      cells: columns.map((library) => {
        const found = libraries[library];
        return found && { value: found.best, text: time(found.best) };
      }),
    })),
  ],
);
console.log(
  "Work of the thread: a wait is not in it. The node answers from memory. Over a network, a round trip of\n20 to 100 ms hides most of these.",
);
