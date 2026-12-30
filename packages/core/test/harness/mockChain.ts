import { Effect } from "effect";
import { type Block, type Hash, Transport } from "../../src/index.ts";

const zeros = (bytes: number) => `0x${"00".repeat(bytes)}`;
const hex = (value: number) => `0x${value.toString(16)}`;

/** A hash that says which block it is of: its fork in the first byte, then its height. */
export const hashOf = (number: number, fork = 0) =>
  `0x${fork.toString(16).padStart(2, "0")}${number.toString(16).padStart(62, "0")}` as Hash.Hash;

/** A block as a node sends it. */
export interface WireBlock {
  readonly hash: Hash.Hash;
  readonly parentHash: Hash.Hash;
  readonly number: string;
  readonly timestamp: string;
}

const block = (number: number, fork: number, parentHash: Hash.Hash, timestamp: number) => ({
  hash: hashOf(number, fork),
  parentHash,
  sha3Uncles: zeros(32),
  miner: zeros(20),
  stateRoot: zeros(32),
  transactionsRoot: zeros(32),
  receiptsRoot: zeros(32),
  logsBloom: null,
  number: hex(number),
  gasLimit: "0x0",
  gasUsed: "0x0",
  timestamp: hex(timestamp),
  extraData: "0x",
  size: "0x0",
  uncles: [],
  transactions: [],
});

/**
 * The block of a receipt, as a node sends it: a wait asks for it, since a receipt may come while its
 * block is still being built.
 */
export const blockOf = ({
  blockHash,
  blockNumber,
}: {
  blockHash: string;
  blockNumber: string;
}) => ({
  ...block(Number(blockNumber), 0, zeros(32) as Hash.Hash, 0),
  hash: blockHash,
});

/** A block of the chain as `Block.watch` gives it. Its header has no base fee, as before London. */
export const head = (wire: WireBlock): Block.Head => ({
  number: BigInt(wire.number),
  hash: wire.hash,
  parentHash: wire.parentHash,
  timestamp: BigInt(wire.timestamp),
});

/** A chain a test writes, behind the methods a watcher of blocks calls. */
export interface MockChain {
  /** Adds blocks at the head, `count` of them, one by default. */
  readonly mine: (count?: number) => void;
  /** Replaces the last `depth` blocks by `count` blocks of a new fork, as many by default. */
  readonly reorg: (depth: number, count?: number) => void;
  /** The block at a height of the chain as it is now, the last one by default. */
  readonly at: (number?: number) => Block.Head;
  /** The same as a node sends it, for a test that pushes it. */
  readonly wireAt: (number?: number) => WireBlock;
  /** What the node answers a call with. */
  readonly answer: (method: string, params: ReadonlyArray<unknown>) => unknown;
  /** Every call the node got, in order. */
  readonly calls: Array<readonly [method: string, ...params: ReadonlyArray<unknown>]>;
  /** How many times a method was called, with these first params when given. */
  readonly count: (method: string, ...params: ReadonlyArray<unknown>) => number;
  /** The node as a transport that cannot push. */
  readonly transport: Transport.Transport["Service"];
}

/**
 * A chain of `length` blocks, `blockTime` seconds apart, on chain `chainId`. It keeps the
 * blocks a reorg left behind: a node still answers for them by hash.
 */
export const make = (
  options: {
    readonly length?: number;
    readonly blockTime?: number;
    readonly chainId?: number;
  } = {},
): MockChain => {
  const { length = 1, blockTime = 12, chainId = 1 } = options;
  const byHash = new Map<string, WireBlock>();
  let canonical: Array<WireBlock> = [];
  let fork = 0;
  const calls: MockChain["calls"] = [];

  const append = () => {
    const parent = canonical.at(-1);
    const number = canonical.length;
    const next = block(
      number,
      fork,
      parent?.hash ?? (zeros(32) as Hash.Hash),
      Math.floor(number * blockTime),
    );
    byHash.set(next.hash, next);
    canonical.push(next);
  };
  const mine = (count = 1) => {
    for (let mined = 0; mined < count; mined++) append();
  };
  mine(length);

  const wireAt = (number = canonical.length - 1) => canonical[number]!;
  const answer: MockChain["answer"] = (method, params) => {
    calls.push([method, ...params]);
    switch (method) {
      case "eth_chainId":
        return hex(chainId);
      case "eth_blockNumber":
        return hex(canonical.length - 1);
      case "eth_getBlockByNumber":
        return (params[0] === "latest" ? canonical.at(-1) : canonical[Number(params[0])]) ?? null;
      case "eth_getBlockByHash":
        return byHash.get(String(params[0])) ?? null;
      default:
        throw new Error(`the mock chain does not serve ${method}`);
    }
  };

  return {
    mine,
    reorg: (depth, count = depth) => {
      canonical = canonical.slice(0, canonical.length - depth);
      fork++;
      mine(count);
    },
    at: (number) => head(wireAt(number)),
    wireAt,
    answer,
    calls,
    count: (method, ...params) =>
      calls.filter(
        ([called, ...given]) =>
          called === method && params.every((param, index) => given[index] === param),
      ).length,
    transport: Transport.Transport.of({
      request: (method, params) =>
        Effect.sync(() => answer(method, params as ReadonlyArray<unknown>)),
    }),
  };
};
