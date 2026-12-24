/**
 * A node with a chain of whole blocks, for what a payment comes to in the end: it mines what waits,
 * takes blocks back, forgets, is late, and says which transactions the chain has.
 */
import { Context, Effect, Fiber, Layer, Logger } from "effect";
import { keccak256, parseTransaction } from "viem";
import { Block, type Hash, type Hex, RpcError, Transport } from "../../../src/index.ts";
import { refusal } from "../../harness/mockPool.ts";
import { alice, ANVIL, bob } from "./kit.ts";

const hex = (value: number | bigint) => `0x${value.toString(16)}`;
const zeros = (bytes: number) => `0x${"00".repeat(bytes)}`;

/** A transaction of alice's, as the node has it. */
export interface Entry {
  readonly hash: Hash.Hash;
  readonly nonce: number;
  /** Its own nonce, and the one of its authorization when alice delegates in it. */
  readonly takes: 1 | 2;
  /** Its type, and the authorization, as a node writes them. */
  readonly wire: object;
  readonly to: string;
  readonly value: bigint;
  readonly cap: bigint;
  readonly tip: bigint;
}

interface Mined {
  readonly number: number;
  readonly hash: string;
  readonly parentHash: string;
  readonly entries: ReadonlyArray<Entry>;
}

const read = (raw: Hex.Hex): Entry => {
  const {
    nonce = 0,
    to,
    value = 0n,
    maxFeePerGas = 0n,
    maxPriorityFeePerGas = 0n,
    authorizationList = [],
  } = parseTransaction(raw);
  const fees = { cap: maxFeePerGas, tip: maxPriorityFeePerGas };
  const written = authorizationList.map(({ chainId, address, nonce, yParity, r, s }) => {
    return { address, r, s, chainId: hex(chainId), nonce: hex(nonce), yParity: hex(yParity!) };
  });
  const kind =
    authorizationList.length === 0
      ? ({ takes: 1, wire: { type: "0x2" } } as const)
      : ({ takes: 2, wire: { type: "0x4", authorizationList: written } } as const);
  return { hash: keccak256(raw), nonce, ...kind, to: (to ?? "").toLowerCase(), value, ...fees };
};

/** How many nonces these take. */
const nonces = (entries: ReadonlyArray<Entry>) =>
  entries.reduce((count, { takes }) => count + takes, 0);

const isTenth = (old: bigint, next: bigint) => next * 10n >= old * 11n;
const paid = ({ cap, tip }: Entry, base: bigint) => (base + tip < cap ? base + tip : cap);

/** What each asks of a replacement: a tenth more of both fees, or of what is paid with the base fee. */
const isEnough = {
  geth: (old: Entry, next: Entry) => isTenth(old.cap, next.cap) && isTenth(old.tip, next.tip),
  besu: (old: Entry, next: Entry, base: bigint) => isTenth(paid(old, base), paid(next, base)),
};

/** What becomes of what is sent to the node. */
export interface Fate {
  /** How long it takes to measure gas, in milliseconds. */
  measuresIn: number;
  /** How long a transaction is on its way to it, whoever still waits for the answer. */
  arrivesIn: number;
  /** How long it takes to answer a transaction after that. It has it at once. */
  answersIn: number;
  /** Whether a transaction is lost on its way: the node never has it, and nobody answers. */
  loses: boolean;
  /** Whether it refuses whatever it is sent. */
  refuses: boolean;
}
const well: Fate = { measuresIn: 0, arrivesIn: 0, answersIn: 0, loses: false, refuses: false };

/** The fate of one send, where several go at once. The others have what the state of the node says. */
export const OwnFate = Context.Reference<Fate | undefined>("test/OwnFate", {
  defaultValue: () => undefined,
});

export const make = () => {
  const blocks: Array<Mined> = [];
  const pool = new Map<number, Entry>();
  /** Every transaction that left for the node, in order, and how many it had taken by then. */
  const sent: Array<Entry & { readonly left: number }> = [];
  /** Those the node took. */
  const taken: Array<Entry & { readonly left: number }> = [];
  /** Which of them took the place of one that waited, and of which. */
  const instead = new Map<number, Entry>();
  /** Which of them share a nonce with others that waited, at the nonce of an authorization. */
  const sharing = new Map<number, ReadonlyArray<Entry>>();
  /** What left the program and has not arrived, by its value. */
  const arriving = new Set<bigint>();
  /** What it said that it took, to a program that still listened, by its value. */
  const accepted = new Set<bigint>();
  /** The nonces it said were too low. */
  const used = new Set<number>();
  /** What a reorg took out of a block last, by each nonce that it takes. */
  const takenBack = new Map<number, Entry>();
  /** What was logged. */
  const logs: Array<string> = [];
  let forks = 0;
  const state = {
    ...well,
    /** Whether it counts what waits: one node of several may have none of it. */
    counts: true,
    /** How many of its last blocks it does not know of yet. */
    late: 0,
    /** Whose rule it has for a replacement, and the base fee of its blocks. */
    client: "geth" as keyof typeof isEnough,
    base: 1n,
  };

  const add = (entries: ReadonlyArray<Entry>) => {
    const number = blocks.length;
    const hash = `0x${hex(forks).slice(2).padStart(8, "0")}${hex(number).slice(2).padStart(56, "0")}`;
    blocks.push({ number, hash, parentHash: blocks.at(-1)?.hash ?? zeros(32), entries });
  };
  for (let number = 0; number < 8; number++) add([]);

  const countOf = (blocks: ReadonlyArray<Mined>) =>
    nonces(blocks.flatMap(({ entries }) => entries));
  const known = () => blocks.slice(0, blocks.length - state.late);
  /** What it takes to be waiting: a block it does not know of leaves its pool as it was. */
  const waiting = (nonce: number) => {
    if (nonce < countOf(known())) return undefined;
    const unseen = blocks.slice(blocks.length - state.late).flatMap(({ entries }) => entries);
    return pool.get(nonce) ?? unseen.find((entry) => entry.nonce === nonce);
  };

  const take = (raw: Hex.Hex, left: number, refuses: boolean) => {
    const entry = read(raw);
    const old = waiting(entry.nonce);
    if (refuses) return Effect.fail(refusal("insufficient funds for gas * price + value"));
    if (entry.nonce < countOf(known())) {
      used.add(entry.nonce);
      return Effect.fail(refusal("nonce too low"));
    }
    if (old?.hash === entry.hash) return Effect.fail(refusal("already known"));
    if (old !== undefined && !isEnough[state.client](old, entry, state.base)) {
      return Effect.fail(refusal("replacement transaction underpriced"));
    }
    if (old !== undefined) instead.set(taken.length, old);
    // but for what is over: a node that is late takes one that can never be mined
    const isBeside = ({ nonce, takes }: Entry) =>
      Math.min(nonce, entry.nonce) >= countOf(blocks) &&
      nonce !== entry.nonce &&
      nonce < entry.nonce + entry.takes &&
      entry.nonce < nonce + takes;
    sharing.set(taken.length, [...pool.values()].filter(isBeside));
    pool.set(entry.nonce, entry);
    taken.push({ ...entry, left });
    return Effect.succeed(entry.hash);
  };

  const wireOf = (entry: Entry, block?: Mined) => ({
    hash: entry.hash,
    ...entry.wire,
    from: alice.address,
    to: entry.to,
    nonce: hex(entry.nonce),
    value: hex(entry.value),
    input: "0x",
    gas: "0x5208",
    gasPrice: hex(entry.cap),
    maxFeePerGas: hex(entry.cap),
    maxPriorityFeePerGas: hex(entry.tip),
    chainId: hex(ANVIL),
    accessList: [],
    blockHash: block?.hash ?? null,
    blockNumber: block === undefined ? null : hex(block.number),
    transactionIndex: block === undefined ? null : hex(block.entries.indexOf(entry)),
    yParity: "0x0",
    v: "0x0",
    r: "0x1",
    s: "0x1",
  });
  const blockOf = (block: Mined | undefined, isWhole: boolean) =>
    block === undefined
      ? null
      : {
          hash: block.hash,
          parentHash: block.parentHash,
          number: hex(block.number),
          sha3Uncles: zeros(32),
          miner: zeros(20),
          stateRoot: zeros(32),
          transactionsRoot: zeros(32),
          receiptsRoot: zeros(32),
          logsBloom: null,
          gasLimit: "0x1c9c380",
          gasUsed: "0x0",
          timestamp: hex(block.number * 12),
          extraData: "0x",
          size: "0x0",
          uncles: [],
          baseFeePerGas: hex(state.base),
          transactions: block.entries.map((entry) => (isWhole ? wireOf(entry, block) : entry.hash)),
        };
  const receiptOf = (entry: Entry, block: Mined) => ({
    transactionHash: entry.hash,
    transactionIndex: hex(block.entries.indexOf(entry)),
    blockHash: block.hash,
    blockNumber: hex(block.number),
    from: alice.address,
    to: entry.to,
    cumulativeGasUsed: "0x5208",
    gasUsed: "0x5208",
    effectiveGasPrice: "0x1",
    type: "0x2",
    contractAddress: null,
    logs: [],
    logsBloom: "0x",
    status: "0x1",
  });
  const find = (hash: unknown) => {
    for (const block of known()) {
      const entry = block.entries.find((entry) => entry.hash === hash);
      if (entry !== undefined) return { entry, block };
    }
    let entry: Entry | undefined;
    for (const { nonce } of taken) if (waiting(nonce)?.hash === hash) entry = waiting(nonce);
    return entry === undefined ? undefined : { entry };
  };

  const answer = (method: string, [first, second]: ReadonlyArray<unknown>) => {
    const seen = known();
    switch (method) {
      case "eth_chainId":
        return hex(ANVIL);
      case "eth_blockNumber":
        return hex(seen.length - 1);
      case "eth_maxPriorityFeePerGas":
        return "0x1";
      case "eth_gasPrice":
        return hex(state.base + 1n);
      case "eth_estimateGas":
        return "authorizationList" in (first as object) ? "0xb3b0" : "0x5208";
      case "eth_getBlockByNumber":
        return blockOf(first === "latest" ? seen.at(-1) : seen[Number(first)], second === true);
      case "eth_getBlockByHash":
        return blockOf(
          blocks.find(({ hash }) => hash === first),
          second === true,
        );
      case "eth_getTransactionByHash": {
        const found = find(first);
        return found === undefined ? null : wireOf(found.entry, found.block);
      }
      case "eth_getTransactionReceipt": {
        const found = find(first);
        return found?.block === undefined ? null : receiptOf(found.entry, found.block);
      }
      case "eth_getTransactionCount": {
        const isHead = second === "latest" || second === "pending";
        let next = countOf(isHead ? seen : seen.slice(0, Number(second) + 1));
        while (state.counts && second === "pending" && waiting(next) !== undefined) next++;
        return hex(next);
      }
      default:
        return null;
    }
  };

  /** The receipt, once it is mined. The node looks twice a second, for as long as it is given. */
  const holding = (
    hash: Hash.Hash,
    left: number,
  ): Effect.Effect<ReturnType<typeof receiptOf>, Transport.Error> =>
    Effect.suspend(() => {
      const found = find(hash);
      if (found?.block !== undefined) return Effect.succeed(receiptOf(found.entry, found.block));
      if (left <= 0) {
        const message = "The transaction was added to the mempool but wasn't processed in time";
        return Effect.fail(RpcError.fromWire({ code: 4, message }));
      }
      return Effect.delay(holding(hash, left - 500), 500);
    });

  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.flatMap(OwnFate, (fate): Effect.Effect<unknown, Transport.Error> => {
        const { measuresIn, arrivesIn, answersIn, loses } = fate ?? state;
        const given = params as ReadonlyArray<unknown>;
        const isHeld = method === "eth_sendRawTransactionSync";
        if (!isHeld && method !== "eth_sendRawTransaction") {
          const answered = Effect.sync(() => answer(method, given));
          const isSlow = method === "eth_estimateGas" && measuresIn > 0;
          return isSlow ? Effect.delay(answered, measuresIn) : answered;
        }
        const raw = given[0] as Hex.Hex;
        const entry = read(raw);
        const left = taken.length;
        sent.push({ ...entry, left });
        if (loses) return Effect.never;
        const { value } = entry;
        arriving.add(value);
        const taking = Effect.suspend(() => {
          arriving.delete(value);
          return take(raw, left, (fate ?? state).refuses);
        });
        const answered: Effect.Effect<unknown, Transport.Error> = isHeld
          ? Effect.flatMap(taking, (hash) => holding(hash, given[1] as number))
          : taking;
        const arrived =
          arrivesIn === 0
            ? answered
            : Effect.flatMap(Effect.forkDetach(Effect.delay(answered, arrivesIn)), Fiber.join);
        const isTaken = Effect.sync(() => accepted.add(value));
        return Effect.flatMap(Effect.exit(arrived), (exit) =>
          answersIn === 0 ? exit : Effect.delay(exit, answersIn),
        ).pipe(
          Effect.tap(() => isTaken),
          // it has it, and no block came in time
          Effect.tapError((error) => ("code" in error && error.code === 4 ? isTaken : Effect.void)),
        );
      }),
  });

  return {
    state,
    /** Whether something waits for a block, whatever is below it. */
    isWaiting: () => pool.size > 0,
    /** What waits at a nonce, whatever is below it. */
    at: (nonce: number) => pool.get(nonce),
    /** The nonce it expects next. */
    expects: () => Number(answer("eth_getTransactionCount", [alice.address, "pending"])),
    /** Whether a warning said which nonce the node waits for. */
    isWarned: () =>
      logs.some((line) => line.includes(` nonce ${countOf(known())} of ${alice.address}`)),
    /** Whether a nonce is missing below one: the node counts nothing that waits at it. */
    isAboveGap: (nonce: number) => {
      let next = countOf(known());
      while (next < nonce && waiting(next) !== undefined) next++;
      return next < nonce;
    },
    /** The nonces below one that nothing is at, in a block or waiting. */
    missing: (below: number): ReadonlyArray<number> => {
      const all: Array<number> = [];
      for (let nonce = countOf(blocks); nonce < below; nonce += pool.get(nonce)?.takes ?? 1) {
        if (!pool.has(nonce)) all.push(nonce);
      }
      return all;
    },
    /** Loses what waits at one nonce, the `index`th of those. */
    forget: (index: number) => {
      const nonces = [...pool.keys()];
      if (nonces.length > 0) pool.delete(nonces[index % nonces.length]!);
    },
    /** The value of all there is: in a block it knows of or not, in its pool, on its way there. */
    has: (): ReadonlySet<bigint> => {
      const entries = [...blocks.flatMap(({ entries }) => entries), ...pool.values()];
      return new Set([...entries.map(({ value }) => value), ...arriving]);
    },
    accepted,
    sent,
    taken,
    instead,
    sharing,
    used,
    takenBack,
    /** What the chain has of alice's, in order. */
    chain: () => blocks.flatMap(({ entries }) => entries),
    /** A block with all of the pool that can be in it. */
    mine: () => {
      const next = countOf(blocks);
      const entries: Array<Entry> = [];
      for (let entry = pool.get(next); entry !== undefined;) {
        entries.push(entry);
        entry = pool.get(next + nonces(entries));
      }
      add(entries);
      for (const nonce of pool.keys()) if (nonce < countOf(blocks)) pool.delete(nonce);
    },
    /** Takes the last blocks back, for as many empty ones. The pool may have what was in them again. */
    reorg: (depth: number, isKept: boolean) => {
      const gone = blocks.splice(blocks.length - depth).flatMap(({ entries }) => entries);
      for (const entry of gone) {
        for (let at = 0; at < entry.takes; at++) takenBack.set(entry.nonce + at, entry);
      }
      forks++;
      for (let number = 0; number < depth; number++) add([]);
      if (!isKept) return;
      for (const entry of gone) if (!pool.has(entry.nonce)) pool.set(entry.nonce, entry);
    },
    /** Another program of alice's uses the next nonce of the chain, in a block at once. Gives that nonce. */
    elsewhere: (value: bigint) => {
      const nonce = countOf(blocks);
      const hash = `0x${hex(forks).slice(2).padStart(8, "0")}${value.toString(16).padStart(56, "f")}`;
      pool.delete(nonce);
      add([
        {
          hash: hash as Hash.Hash,
          nonce,
          takes: 1,
          wire: { type: "0x2" },
          to: bob.address,
          value,
          cap: 1n,
          tip: 1n,
        },
      ]);
      return nonce;
    },
    provide: Effect.provide(
      Layer.mergeAll(
        Layer.succeed(Transport.Transport)(transport),
        Layer.succeed(Block.Interval)("2 seconds"),
        Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
      ),
    ),
  };
};
