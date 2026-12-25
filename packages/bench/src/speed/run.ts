/**
 * What a person waits for: each job done by every library, on the same values.
 *
 *   vpx src/speed/run.ts [--only=read,block] [--rounds=7]
 *
 * Each job has a process of its own, so that no other job shapes what V8 makes of it. All the
 * libraries give the same value first, or the job fails. Then they take turns, for a number of
 * rounds that start with another one each time. A time is what the thread worked, not what the clock
 * says: other programs disturb it less, and a wait is not in it. The best round is what the table
 * shows, and the median beside it says how quiet the machine was.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { args, here } from "../size/programs.ts";
import type { Job } from "./jobs/job.ts";

/** The jobs, in the order of the table, and the file each is in. */
export const jobs = {
  "parse-abi": "pure",
  "encode-call": "pure",
  "decode-amount": "pure",
  "encode-structs": "pure",
  "decode-structs": "pure",
  "hash-typed-data": "pure",
  "sign-message": "pure",
  recover: "pure",
  "balance-http": "node",
  read: "node",
  multicall: "node",
  block: "node",
  logs: "node",
  send: "node",
  wait: "node",
} as const;

export interface Speed {
  readonly job: string;
  readonly title: string;
  /** Nanoseconds for one operation, by library. */
  readonly libraries: Readonly<Record<string, { readonly best: number; readonly median: number }>>;
}

/** How long a library works in one round, in milliseconds. */
const ROUND = 60;

const isPromise = (value: unknown): value is Promise<unknown> =>
  typeof (value as { then?: unknown } | null)?.then === "function";

/** How long this thread has worked, in milliseconds. */
const worked = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1_000;
};

/** Times `count` runs, in milliseconds: with an `await` for each only if a run gives a promise. */
const timed = async (once: () => unknown, count: number, awaited: boolean) => {
  const started = worked();
  if (awaited) for (let index = 0; index < count; index++) await once();
  else for (let index = 0; index < count; index++) once();
  return worked() - started;
};

const measure = async (name: string, job: Job, rounds: number): Promise<Speed> => {
  const { contenders, same, per = 1 } = job;
  const values = await Promise.all(
    Object.entries(contenders).map(async ([library, once]) => [library, same(await once())]),
  );
  for (const [library, value] of values)
    if (value !== values[0]![1])
      throw new Error(
        `${name}: ${library} gives ${value}\n${values[0]![0]} gives ${values[0]![1]}`,
      );

  const lanes = await Promise.all(
    Object.entries(contenders).map(async ([library, once]) => {
      const first = once();
      if (isPromise(first)) await first;
      return { library, once, awaited: isPromise(first), count: 1, taken: [] as Array<number> };
    }),
  );
  // Warm, and how many runs fill a round.
  for (const lane of lanes)
    for (let warm = 0; warm < 4; warm++) {
      const ms = await timed(lane.once, lane.count, lane.awaited);
      lane.count = Math.max(1, Math.round((lane.count * ROUND) / Math.max(ms, 0.01)));
      if (ms < ROUND / 100) warm--;
    }
  for (let round = 0; round < rounds; round++)
    for (let turn = 0; turn < lanes.length; turn++) {
      const lane = lanes[(round + turn) % lanes.length]!;
      lane.taken.push((await timed(lane.once, lane.count, lane.awaited)) / lane.count);
    }
  return {
    job: name,
    title: job.title,
    libraries: Object.fromEntries(
      lanes.map(({ library, taken }) => {
        const sorted = taken.sort((a, b) => a - b).map((ms) => Math.round((ms * 1e7) / per) / 10);
        return [library, { best: sorted[0]!, median: sorted[Math.floor(sorted.length / 2)]! }];
      }),
    ),
  };
};

/** Every job, one after the other: two at once would time each other. */
export const speeds = (
  options: { readonly only?: ReadonlyArray<string>; readonly rounds?: number } = {},
): ReadonlyArray<Speed> =>
  Object.keys(jobs)
    .filter((job) => options.only?.includes(job) ?? true)
    .map((job) => {
      const { stdout, stderr, status } = spawnSync(
        process.execPath,
        [join(here, "..", "speed", "run.ts"), `--job=${job}`, `--rounds=${options.rounds ?? 7}`],
        { encoding: "utf8" },
      );
      if (status !== 0) throw new Error(`${job}: ${stderr}`);
      return JSON.parse(stdout) as Speed;
    });

export const time = (ns: number) =>
  ns < 1_000
    ? `${ns.toFixed(0)} ns`
    : ns < 1_000_000
      ? `${(ns / 1_000).toFixed(ns < 10_000 ? 1 : 0)} µs`
      : `${(ns / 1_000_000).toFixed(ns < 10_000_000 ? 1 : 0)} ms`;

if (process.argv[1]?.endsWith("speed/run.ts")) {
  const options = args();
  const rounds = Number(options.get("rounds") ?? 7);
  const job = options.get("job") as keyof typeof jobs | undefined;
  if (job !== undefined) {
    const file =
      jobs[job] === "pure" ? await import("./jobs/pure.ts") : await import("./jobs/node.ts");
    const all: Readonly<Record<string, Job>> = "pure" in file ? file.pure : file.node;
    process.stdout.write(JSON.stringify(await measure(job, all[job]!, rounds)));
    process.exit(0);
  }
  const only = options.list("only");
  const all = speeds({ rounds, ...(only !== undefined && { only }) });
  for (const { title, libraries } of all)
    console.log(
      `${title.padEnd(40)}${Object.entries(libraries)
        .map(([library, { best, median }]) =>
          `${library} ${time(best)} (${time(median)})`.padEnd(30),
        )
        .join("")}`,
    );
}
