import { Effect } from "effect";
import { type Address, Hash, type Hex, RpcError, Transport } from "../../src/index.ts";
import * as MockChain from "../harness/mockChain.ts";

const hex = (value: number | bigint) => `0x${value.toString(16)}`;
const word = (value: number | bigint | string) =>
  `0x${(typeof value === "string" ? value.slice(2) : value.toString(16)).padStart(64, "0")}` as Hex.Hex;

/** The contract every log of the mock node comes from. */
export const token = `0x${"70".repeat(20)}` as Address.Address;
/** Who every transfer of the mock node goes to. */
export const receiver = `0x${"b0".repeat(20)}` as Address.Address;

/** The first topic of a transfer. */
export const transfer = Hash.keccak256Utf8("Transfer(address,address,uint256)");

interface WireLog {
  readonly address: string;
  readonly topics: ReadonlyArray<string>;
  readonly data: string;
  readonly blockHash: string;
  readonly blockNumber: string;
  readonly transactionHash: string;
  readonly transactionIndex: string;
  readonly logIndex: string;
  readonly removed: boolean;
}

interface WireFilter {
  readonly address?: string | ReadonlyArray<string>;
  readonly topics?: ReadonlyArray<string | ReadonlyArray<string> | null>;
  readonly fromBlock?: string;
  readonly toBlock?: string;
  readonly blockHash?: string;
}

const matches = (filter: WireFilter, log: WireLog) =>
  (filter.address === undefined || [filter.address].flat().includes(log.address)) &&
  (filter.topics ?? []).every(
    (topic, index) => topic === null || [topic].flat().includes(log.topics[index]!),
  );

/** What the node refuses, as a test sets it while it runs. */
export interface Limits {
  /** `eth_getLogs` over more blocks than this is refused, with `refusal` as its message. */
  maxRange: number | undefined;
  refusal: string;
  /** `"none"`: the node has no filter method. `"lost"`: it takes a filter and never answers for it. */
  filters: "kept" | "lost" | "none";
  /** What a node that has no filter method answers with: -32601, unless a test says otherwise. */
  noMethod: number;
  /** Whether the node still answers for a block a reorg left behind, as Geth does. Otherwise it does not know it. */
  orphans: boolean;
}

/** A chain whose blocks hold transfers of a token, behind the methods the events ask a node. */
export interface MockNode {
  readonly chain: MockChain.MockChain;
  readonly limits: Limits;
  /** Mines a block that holds as many transfers, one by default. Their values count up from 1. */
  readonly emit: (transfers?: number) => void;
  /** Replaces the last `depth` blocks by as many that hold nothing. */
  readonly reorg: (depth: number, count?: number) => void;
  /** What a subscription to these logs is pushed: what was mined, and taken back, since this was last asked. */
  readonly news: () => ReadonlyArray<unknown>;
  /** Makes the node forget every filter, as one that restarts does. */
  readonly forget: () => void;
  /** Every call the node got, in order. */
  readonly calls: Array<readonly [method: string, ...params: ReadonlyArray<unknown>]>;
  /** The calls of a method. */
  readonly called: (method: string) => ReadonlyArray<ReadonlyArray<unknown>>;
  /** The filters the node holds. */
  readonly filters: () => number;
  /** What the node answers a call with. A refusal is an `RpcError` that is thrown. */
  readonly answer: (method: string, params: ReadonlyArray<unknown>) => unknown;
  /** The node as a transport that cannot push. */
  readonly transport: Transport.Transport["Service"];
}

/** A chain of `length` blocks with no log in them. It refuses a range that ends after its head, as Erigon does. */
export const make = (
  options: { readonly length?: number; readonly chainId?: number } = {},
): MockNode => {
  const chain = MockChain.make({ length: 1, ...options });
  const limits: Limits = {
    maxRange: undefined,
    refusal: "limit exceeded",
    filters: "kept",
    noMethod: -32601,
    orphans: true,
  };
  const calls: MockNode["calls"] = [];
  const logs = new Map<string, Array<WireLog>>();
  // What a filter or a subscription is told, in order: each log as it is mined, and again as removed.
  const told: Array<WireLog> = [];
  const filters = new Map<string, { readonly filter: WireFilter; position: number }>();
  let value = 0;
  let nextFilter = 0;
  let pushed = 0;

  const head = () => Number(chain.at().number);
  const refuse = (code: number, message: string): never => {
    throw RpcError.fromWire({ code, message });
  };

  const emit: MockNode["emit"] = (transfers = 1) => {
    chain.mine();
    const block = chain.wireAt();
    const mined = Array.from({ length: transfers }, (_, index): WireLog => ({
      address: token,
      topics: [transfer, word(0), word(receiver)],
      data: word(++value),
      blockHash: block.hash,
      blockNumber: block.number,
      transactionHash: word(value),
      transactionIndex: hex(index),
      logIndex: hex(index),
      removed: false,
    }));
    logs.set(block.hash, mined);
    told.push(...mined);
  };

  const numberOf = (block: string | undefined) =>
    block === undefined || block === "latest" ? head() : block === "earliest" ? 0 : Number(block);

  const getLogs = (filter: WireFilter) => {
    if (filter.blockHash !== undefined) {
      const block = chain.answer("eth_getBlockByHash", [filter.blockHash]) as {
        readonly number: string;
      } | null;
      const onChain =
        block !== null && chain.wireAt(Number(block.number))?.hash === filter.blockHash;
      if (block === null || (!onChain && !limits.orphans)) refuse(-32000, "unknown block");
      return (logs.get(filter.blockHash) ?? []).filter((log) => matches(filter, log));
    }
    const [from, to] = [numberOf(filter.fromBlock), numberOf(filter.toBlock)];
    if (from > head() || to > head()) {
      refuse(-32602, "block range extends beyond current head block");
    }
    if (limits.maxRange !== undefined && to - from + 1 > limits.maxRange) {
      refuse(-32000, limits.refusal);
    }
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, index) =>
      (logs.get(chain.wireAt(from + index).hash) ?? []).filter((log) => matches(filter, log)),
    ).flat();
  };

  const answer: MockNode["answer"] = (method, params) => {
    calls.push([method, ...params]);
    const filtering = method.includes("Filter");
    if (filtering && limits.filters === "none") {
      refuse(limits.noMethod, `the method ${method} does not exist/is not available`);
    }
    switch (method) {
      case "eth_getLogs":
        return getLogs(params[0] as WireFilter);
      case "eth_newFilter": {
        const id = hex(++nextFilter);
        if (limits.filters === "kept") {
          filters.set(id, { filter: params[0] as WireFilter, position: told.length });
        }
        return id;
      }
      case "eth_getFilterChanges": {
        const installed = filters.get(String(params[0])) ?? refuse(-32000, "filter not found");
        const changes = told
          .slice(installed.position)
          .filter((log) => matches(installed.filter, log));
        installed.position = told.length;
        return changes;
      }
      case "eth_uninstallFilter":
        return filters.delete(String(params[0]));
      default:
        return chain.answer(method, params);
    }
  };

  return {
    chain,
    limits,
    emit,
    reorg: (depth, count = depth) => {
      const lost = Array.from({ length: depth }, (_, index) =>
        chain.wireAt(head() - depth + 1 + index),
      );
      told.push(
        ...lost
          .flatMap((block) => logs.get(block.hash) ?? [])
          .map((log) => ({ ...log, removed: true })),
      );
      chain.reorg(depth, count);
    },
    news: () => told.slice(pushed, (pushed = told.length)),
    forget: () => filters.clear(),
    calls,
    called: (method) =>
      calls.filter(([called]) => called === method).map(([, ...params]) => params),
    filters: () => filters.size,
    answer,
    transport: Transport.Transport.of({
      request: (method, params) =>
        Effect.try({
          try: () => answer(method, params as ReadonlyArray<unknown>),
          catch: (error) => error as RpcError.RpcError,
        }),
    }),
  };
};
