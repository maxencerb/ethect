import type { Ev } from "../../src/index.ts";
import type { Transfer } from "../contract/definitions.ts";
import type * as MockNode from "./mockNode.ts";

type Page = Ev.Page<typeof Transfer>;

/** Numbers from 0 to 1, the same ones for a seed. */
export const random = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/**
 * A store that takes something out only when the page says that it replaces it: one that does not
 * say so leaves the logs of both chains in it.
 */
export const storing = () => {
  let logs: ReadonlyArray<string> = [];
  let ends: ReadonlyArray<Ev.Cursor> = [];
  return {
    logs: () => logs,
    ends: () => ends,
    save: ({ fromBlock, toBlock, hash, events, replaces }: Page) => {
      const before = <A>(list: ReadonlyArray<A>, number: (each: A) => bigint) =>
        replaces ? list.filter((each) => number(each) < fromBlock) : list;
      logs = [
        ...before(logs, (log) => BigInt(log.split(" ")[0]!)),
        ...events.map(({ log, value }) => `${log.blockNumber} ${log.blockHash} ${value}`),
      ];
      ends = [...before(ends, (end) => end.toBlock), { toBlock, hash }].slice(-64);
    },
  };
};

/** What a store should hold: the logs of the chain as it is, up to a block. */
export const onChain = (node: MockNode.MockNode, to = Number(node.chain.at().number)) =>
  (
    node.answer("eth_getLogs", [{ fromBlock: "0x0", toBlock: `0x${to.toString(16)}` }]) as Array<{
      readonly blockNumber: string;
      readonly blockHash: string;
      readonly data: string;
    }>
  ).map((log) => `${BigInt(log.blockNumber)} ${log.blockHash} ${BigInt(log.data)}`);

/** Every log of the chain as it is, by its block and what it holds. */
export const allOf = (node: MockNode.MockNode) =>
  (
    node.answer("eth_getLogs", [{ fromBlock: "0x0", toBlock: "latest" }]) as ReadonlyArray<{
      readonly blockHash: string;
      readonly data: string;
    }>
  ).map(({ blockHash, data }) => `${blockHash} ${BigInt(data)}`);

/**
 * What is wrong with what a watcher was given, read in order. Nothing, when each log that is
 * taken back was there, each one that is given was not, and what is left is the chain.
 */
export const wrongIn = (
  events: ReadonlyArray<Ev.Of<typeof Transfer>>,
  chain: ReadonlyArray<string>,
) => {
  const wrong: Array<string> = [];
  const there = new Set<string>();
  for (const { log, value } of events) {
    const key = `${log.blockHash} ${value}`;
    if (log.removed ? !there.delete(key) : there.has(key)) {
      wrong.push(`${log.removed ? "took back" : "gave"} ${value}@${log.blockNumber} twice`);
    }
    if (!log.removed) there.add(key);
  }
  for (const key of chain) if (!there.delete(key)) wrong.push(`missed ${key}`);
  for (const key of there) wrong.push(`never took back ${key}`);
  return wrong;
};
