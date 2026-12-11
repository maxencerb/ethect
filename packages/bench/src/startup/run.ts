/**
 * Cold start: each target is imported by a fresh `node` process, many times, round-robin, and
 * the median is kept. Also how many modules and bytes of source each import evaluates, and
 * the time to a first result against a provider in memory. Writes `results/startup.json`.
 *
 *   vpx src/startup/run.ts [--runs=15] [--core=<tree>/packages/core]
 *
 * `--core` adds the `@ethect/core` targets once more, imported from another tree's `dist`
 * (`vp pack` there first): a fix measured against the installed build.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bench = join(here, "..", "..");

const option = (name: string) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const runs = Number(option("runs") ?? 15);
const core = option("core");

interface Target {
  readonly name: string;
  /** `node <script> ...args` */
  readonly script: string;
  readonly args: ReadonlyArray<string>;
  /** Counted for modules and bytes: the specifiers imported. */
  readonly count?: ReadonlyArray<string>;
}

const importing = (name: string, ...specifiers: Array<string>): Target => ({
  name,
  script: join(here, "import.mjs"),
  args: specifiers,
  count: specifiers,
});

/** A path of another tree's package, as its `exports` map it: a file URL. */
const fromTree = (tree: string, specifier: string): string => {
  const exports = (
    JSON.parse(readFileSync(join(tree, "package.json"), "utf8")) as {
      exports: Record<string, string>;
    }
  ).exports;
  const subpath = `.${specifier.slice("@ethect/core".length)}`;
  const file = exports[subpath];
  if (file === undefined) throw new Error(`${specifier} is not exported by ${tree}`);
  return pathToFileURL(join(tree, file)).href;
};

const ethectTargets = (label: string, resolve: (specifier: string) => string): Array<Target> => [
  importing(`${label}`, resolve("@ethect/core")),
  importing(`${label}/rpc`, resolve("@ethect/core/rpc")),
  importing(`${label}/chains`, resolve("@ethect/core/chains")),
  importing(`${label}/Address`, resolve("@ethect/core/Address")),
  importing(
    `${label} + chains + rpc`,
    resolve("@ethect/core"),
    resolve("@ethect/core/chains"),
    resolve("@ethect/core/rpc"),
  ),
];

const targets: Array<Target> = [
  importing("effect", "effect"),
  importing("effect/Effect", "effect/Effect"),
  ...ethectTargets("@ethect/core", (specifier) => specifier),
  ...(core === undefined ? [] : ethectTargets("tree:@ethect/core", (s) => fromTree(core, s))),
  importing("viem", "viem"),
  importing("viem + viem/chains", "viem", "viem/chains"),
  importing("ox", "ox"),
  { name: "first result: ethect", script: join(here, "first", "ethect.mjs"), args: [] },
  { name: "first result: viem", script: join(here, "first", "viem.mjs"), args: [] },
  { name: "first result: ox", script: join(here, "first", "ox.mjs"), args: [] },
];

interface Sample {
  readonly importMs: number;
  readonly uptimeMs: number;
  readonly firstMs?: number;
}

const once = (target: Target): Sample => {
  const result = spawnSync(process.execPath, [target.script, ...target.args], {
    cwd: bench,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`${target.name}: ${result.stderr}`);
  return JSON.parse(result.stdout) as Sample;
};

const quantile = (values: ReadonlyArray<number>, q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = Math.floor(at);
  return sorted[low]! + (sorted[Math.ceil(at)]! - sorted[low]!) * (at - low);
};

const before = loadavg();
// one warm-up run each: the file system cache, not the process, is what it warms
for (const target of targets) once(target);
const samples = new Map<string, Array<Sample>>(targets.map((target) => [target.name, []]));
for (let run = 0; run < runs; run++) {
  for (const target of targets) samples.get(target.name)!.push(once(target));
  process.stderr.write(".");
}
process.stderr.write("\n");

const counted = new Map<string, { modules: number; bytes: number; byPackage: unknown }>();
for (const target of targets) {
  if (target.count === undefined) continue;
  const result = spawnSync(process.execPath, [join(here, "modules.mjs"), ...target.count], {
    cwd: bench,
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`${target.name}: ${result.stderr}`);
  counted.set(target.name, JSON.parse(result.stdout));
}

const rows = targets.map((target) => {
  const all = samples.get(target.name)!;
  const imports = all.map((sample) => sample.importMs);
  const firsts = all.flatMap((sample) => (sample.firstMs === undefined ? [] : [sample.firstMs]));
  return {
    target: target.name,
    runs: all.length,
    importMs: {
      p25: quantile(imports, 0.25),
      median: quantile(imports, 0.5),
      p75: quantile(imports, 0.75),
    },
    firstMs: firsts.length === 0 ? undefined : quantile(firsts, 0.5),
    processMs: quantile(
      all.map((sample) => sample.uptimeMs),
      0.5,
    ),
    ...counted.get(target.name),
  };
});

const results = join(bench, "results");
mkdirSync(results, { recursive: true });
writeFileSync(
  join(results, "startup.json"),
  `${JSON.stringify(
    {
      measured: new Date().toISOString(),
      node: process.version,
      cpus: cpus().length,
      loadavg: { before, after: loadavg() },
      note: "importMs: await import() in a fresh process, ms; processMs: process.uptime() at the end; firstMs: layer or client built and one eth_getBalance answered in memory; bytes: source loaded, comments included",
      rows,
    },
    null,
    2,
  )}\n`,
);

const ms = (value: number | undefined) => (value === undefined ? "" : value.toFixed(1));
console.log(
  `\nCold start, ${runs} fresh processes each, node ${process.version}, load ${before.map((each) => each.toFixed(1)).join(" ")}\n`,
);
const header = [
  "target",
  "import ms (median)",
  "p25-p75",
  "first call ms",
  "process ms",
  "modules",
  "source kB",
];
const lines = rows.map((row) => [
  row.target,
  ms(row.importMs.median),
  `${ms(row.importMs.p25)}-${ms(row.importMs.p75)}`,
  ms(row.firstMs),
  ms(row.processMs),
  row.modules === undefined ? "" : String(row.modules),
  row.bytes === undefined ? "" : (row.bytes / 1000).toFixed(0),
]);
const widths = header.map((title, index) =>
  Math.max(title.length, ...lines.map((line) => line[index]!.length)),
);
const pad = (line: ReadonlyArray<string>) =>
  line
    .map((cell, index) =>
      index === 0 ? cell.padEnd(widths[index]!) : cell.padStart(widths[index]!),
    )
    .join("  ");
console.log(pad(header));
console.log(widths.map((width) => "-".repeat(width)).join("  "));
for (const line of lines) console.log(pad(line));
