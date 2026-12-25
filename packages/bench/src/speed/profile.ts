/**
 * Where the time of one job goes, for one library: the functions that take the most by themselves,
 * then with what they call.
 *
 *   vpx src/speed/profile.ts send [ethect] [--ms=2000] [--top=25]
 */
import { Session } from "node:inspector/promises";
import type { Profiler } from "node:inspector";
import { args } from "../size/programs.ts";
import type { Job } from "./jobs/job.ts";
import { jobs, time } from "./run.ts";

const options = args();
const [job, library = "ethect"] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const file = jobs[job as keyof typeof jobs];
const { contenders, per = 1 } = (
  file === "pure"
    ? ((await import("./jobs/pure.ts")).pure as Record<string, Job>)
    : ((await import("./jobs/node.ts")).node as Record<string, Job>)
)[job!]!;
const once = contenders[library]!;

const work = async (ms: number) => {
  const started = performance.now();
  let runs = 0;
  while (performance.now() - started < ms) {
    await once();
    runs++;
  }
  return ((performance.now() - started) * 1e6) / runs / per;
};
await work(500);
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.setSamplingInterval", { interval: 100 });
await session.post("Profiler.start");
const ns = await work(Number(options.get("ms") ?? 2_000));
const { profile } = await session.post("Profiler.stop");

const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
const parents = new Map<number, number>();
for (const node of profile.nodes)
  for (const child of node.children ?? []) parents.set(child, node.id);
const name = ({ callFrame: { functionName, url, lineNumber } }: Profiler.ProfileNode) =>
  `${functionName || "(anonymous)"} ${url.replace(/^.*node_modules\//, "").replace(/^.*\/packages\//, "")}:${lineNumber + 1}`;
const alone = new Map<string, number>();
const within = new Map<string, number>();
for (const id of profile.samples ?? []) {
  const seen = new Set<string>();
  for (let at: number | undefined = id; at !== undefined; at = parents.get(at)) {
    const each = name(nodes.get(at)!);
    if (at === id) alone.set(each, (alone.get(each) ?? 0) + 1);
    if (!seen.has(each)) within.set(each, (within.get(each) ?? 0) + 1);
    seen.add(each);
  }
}
const total = profile.samples?.length ?? 1;
const show = (title: string, counts: ReadonlyMap<string, number>) => {
  console.log(`\n${title}`);
  for (const [each, count] of [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, Number(options.get("top") ?? 25)))
    console.log(
      `${((100 * count) / total).toFixed(1).padStart(5)}%  ${time((ns * count) / total).padStart(8)}  ${each}`,
    );
};
console.log(`${job}, ${library}: ${time(ns)}`);
show("alone", alone);
show("with what it calls", within);
process.exit(0);
