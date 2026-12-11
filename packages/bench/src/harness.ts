import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Bench } from "tinybench";

/** One way of doing the work, per library: `ethect`, `viem`, `ox`, or a variant such as `ethect (sync)`. */
export type Contenders = Readonly<Record<string, () => unknown>>;

export interface CompareOptions {
  /** Milliseconds of measurement per contender. */
  readonly time?: number;
  /**
   * Turns each contender's result into a comparable value: the harness runs
   * every contender once and fails when two disagree, so that no line of the
   * table measures less work than another.
   */
  readonly same?: (result: unknown) => unknown;
}

export interface Line {
  readonly group: string;
  readonly contender: string;
  /** Nanoseconds per operation, the mean. */
  readonly ns: number;
  /** Nanoseconds per operation, the median. */
  readonly p50: number;
  readonly p99: number;
  /** Relative margin of error, in percent. */
  readonly rme: number;
  readonly samples: number;
  /** How many times slower than the fastest contender of the group. */
  readonly slower: number;
}

const here = dirname(fileURLToPath(import.meta.url));
const results = join(here, "..", "results");

const json = (value: unknown) =>
  JSON.stringify(value, (_, each) => (typeof each === "bigint" ? `${each}n` : each));

const format = (ns: number) =>
  ns < 1_000
    ? `${ns.toFixed(0)} ns`
    : ns < 1_000_000
      ? `${(ns / 1_000).toFixed(2)} µs`
      : `${(ns / 1_000_000).toFixed(2)} ms`;

/**
 * Runs the contenders of one group side by side in this process, prints a
 * table, and appends each line to `results/<file>.jsonl`.
 */
export const compare = async (
  file: string,
  group: string,
  contenders: Contenders,
  options: CompareOptions = {},
): Promise<ReadonlyArray<Line>> => {
  if (options.same !== undefined) {
    const seen = await Promise.all(
      Object.entries(contenders).map(async ([name, run]) => [
        name,
        json(options.same!(await run())),
      ]),
    );
    const [first, ...rest] = seen;
    for (const [name, value] of rest)
      if (value !== first![1])
        throw new Error(`${group}: ${name} gives ${value}, ${first![0]} gives ${first![1]}`);
  }
  const bench = new Bench({ time: options.time ?? 500, warmupTime: 100 });
  for (const [name, run] of Object.entries(contenders)) bench.add(name, run);
  const tasks = await bench.run();
  const measured = tasks.map((task) => {
    const result = task.result;
    if (result.state !== "completed") throw new Error(`${group}: ${task.name} ${result.state}`);
    return { contender: task.name, latency: result.latency };
  });
  const fastest = Math.min(...measured.map((each) => each.latency.mean));
  const lines = measured.map(({ contender, latency }): Line => ({
    group,
    contender,
    ns: latency.mean * 1e6,
    p50: latency.p50 * 1e6,
    p99: latency.p99 * 1e6,
    rme: latency.rme,
    samples: latency.samples?.length ?? 0,
    slower: latency.mean / fastest,
  }));
  console.log(`\n${group}`);
  for (const line of lines)
    console.log(
      `  ${line.contender.padEnd(22)} ${format(line.ns).padStart(11)}  ±${line.rme.toFixed(1).padStart(4)}%  ${
        line.slower === 1 ? "fastest" : `${line.slower.toFixed(2)}x`
      }`,
    );
  mkdirSync(results, { recursive: true });
  for (const line of lines) appendFileSync(join(results, `${file}.jsonl`), `${json(line)}\n`);
  return lines;
};
