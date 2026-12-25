/**
 * A node that runs frame transactions, as far as a program sees: it counts nonces, takes the
 * bytes, simulates calls and gives receipts, in the shapes geth has. What each call does is
 * said by the test, by the address it goes to. Blocks are mined when the test says so, twelve
 * seconds apart, whatever the clock says.
 */
import { Clock, Effect, Redacted } from "effect";
import { keccak256, parseTransaction } from "viem";
import * as Rlp from "../../src/crypto/Rlp.ts";
import { FrameTx } from "../../src/experimental.ts";
import { EXPIRY_VERIFIER } from "../../src/experimental/frames/protocol.ts";
import {
  Address,
  Block,
  type Hash,
  Hex,
  RpcError,
  Transport,
  TransportError,
} from "../../src/index.ts";
import { accounts, ok } from "../crypto/keys.ts";
import * as MockChain from "../harness/mockChain.ts";

export const CHAIN = 1337;
export const [alice, bob] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
export const key = Redacted.make(alice.hex);

/** What a request ends with when the node does not answer it. */
export const silence = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node could not be reached",
});

/** An address of one repeated byte. */
export const at = (byte: string) => Address.makeUnsafe(`0x${byte.repeat(20)}`);

const hex = (value: bigint | number) => `0x${value.toString(16)}` as Hex.Hex;

/** What a call to an address does. */
export type Does =
  | {
      readonly execution: bigint;
      readonly state?: bigint;
      /** State it adds and takes back: it needs it, and does not use it. */
      readonly back?: bigint;
    }
  | { readonly reverts: Hex.Hex }
  | { readonly fails: string };

const PLAIN: Does = { execution: 3_000n };

/** The answer of a client that simulates one block a call, with a call that burns beside it. */
const simulated = (block: object, calls: ReadonlyArray<Record<string, string>>, does: Script) => {
  let execution = 0n;
  let state = 0n;
  const answered = calls.map((call) => {
    const gas = call["gas"] === undefined ? undefined : BigInt(call["gas"]);
    // the call that burns fails, out of what it was given
    const burns = call["from"] === call["to"];
    const done: Does = burns ? { execution: gas! } : does(call["to"]!.toLowerCase());
    if ("reverts" in done) {
      return {
        status: "0x0",
        returnData: done.reverts,
        gasUsed: "0x5208",
        logs: [],
        error: { code: 3, message: "execution reverted", data: done.reverts },
      };
    }
    if ("fails" in done) {
      return {
        status: "0x0",
        returnData: "0x",
        gasUsed: "0x5208",
        logs: [],
        error: { code: -32015, message: done.fails },
      };
    }
    const needed = done.execution + (done.state ?? 0n) + (done.back ?? 0n);
    if (!burns && gas !== undefined && gas < needed) {
      return {
        status: "0x0",
        returnData: "0x",
        gasUsed: hex(gas),
        logs: [],
        error: { code: -32015, message: "out of gas" },
      };
    }
    execution += done.execution;
    state += done.state ?? 0n;
    const gasUsed = hex(done.execution + (done.state ?? 0n));
    return !burns
      ? { status: "0x1", returnData: "0x", gasUsed, logs: [] }
      : {
          status: "0x0",
          returnData: "0x",
          gasUsed,
          logs: [],
          error: { code: -32015, message: "invalid opcode: INVALID" },
        };
  });
  return { ...block, gasUsed: hex(execution > state ? execution : state), calls: answered };
};

type Script = (to: string) => Does;

/** The fields of the bytes, in the order EIP-8141 gives them. */
type Bytes = Uint8Array;
type Fields = [
  chainId: Bytes,
  nonceKeys: [],
  nonce: Bytes,
  sender: Bytes,
  frames: Array<
    [mode: Bytes, flags: Bytes, target: Bytes, gas: [Bytes, Bytes], value: Bytes, data: Bytes]
  >,
  fees: [maxFee: Bytes, tip: Bytes],
  blobs: Array<Bytes>,
];

/** What a node says when it takes no transaction. */
const refusal = (message: string) => RpcError.fromWire({ code: -32000, message });

const wireFrames = (hash: string, raw: Hex.Hex) => {
  const fields = ok(Rlp.decode(ok(Hex.toBytesResult(raw)).slice(1))) as unknown as Fields;
  const [chainId, , nonce, sender, frames, [maxFee, tip], blobs] = fields;
  const number = (bytes: Bytes) => hex(BigInt(`0x0${Hex.fromBytes(bytes).slice(2)}`));
  return {
    type: "0x6",
    hash,
    chainId: number(chainId),
    nonce: number(nonce),
    from: Hex.fromBytes(sender),
    frames: frames.map(([mode, flags, target, [execution, state], value, data]) => ({
      mode: number(mode),
      flags: number(flags),
      target: target.length === 0 ? null : Hex.fromBytes(target),
      executionGas: number(execution),
      stateGas: number(state),
      value: number(value),
      data: Hex.fromBytes(data),
    })),
    maxFee: number(maxFee),
    maxPriorityFeePerGas: number(tip),
    blobVersionedHashes: blobs.map(Hex.fromBytes),
  };
};

const wireOf = (hash: string, raw: Hex.Hex) =>
  raw.startsWith("0x06") ? wireFrames(hash, raw) : wireOrdinary(hash, raw);

export interface Options {
  readonly does?: Script;
  readonly nonce?: number;
  readonly chainId?: number;
  /** What it does of `eth_simulateV1`: nothing, or with too little gas for what is asked. */
  readonly simulates?: "nothing" | "less";
  /** Whether its count of what is pending has what waits in its pool. Some say what is mined. */
  readonly countsPool?: boolean;
  /** Whether a transaction whose time is over leaves its pool. */
  readonly evicts?: boolean;
  /**
   * How many milliseconds the node that answers a request is behind, for an address with two of
   * them. One that is behind has no pool. What is sent reaches the first one.
   */
  readonly behind?: (method: string, params: ReadonlyArray<unknown>) => number;
  /** Whether it no longer has the state of the blocks before the last one. */
  readonly prunes?: boolean;
}

/** More transactions than any test prepares: a send that never ends would hang the test. */
const MOST = 1000;

/** What is known of the bytes of a transaction: they are read once. */
const known = new Map<Hex.Hex, Read>();
interface Read {
  readonly nonce: number;
  readonly hash: Hash.Hash;
  /** The most it pays. */
  readonly pays: bigint;
  readonly until?: bigint | undefined;
}
const frameOf = (raw: Hex.Hex): Read => {
  const transaction = ok(FrameTx.parseResult(raw));
  const { nonce, maxFee, frames } = transaction;
  const end = frames.find(({ target }) => target === EXPIRY_VERIFIER);
  const hash = ok(FrameTx.hashResult(transaction));
  return { nonce: Number(nonce), hash, pays: maxFee, until: end && BigInt(end.data) };
};
/** One that a key signed. */
const ordinaryOf = (raw: Hex.Hex): Read => {
  const { nonce = 0, gas = 0n, maxFeePerGas = 0n } = parseTransaction(raw);
  return { nonce, hash: keccak256(raw), pays: gas * maxFeePerGas };
};
/** What is read of the bytes of a transaction. */
export const readOf = (raw: Hex.Hex): Read => {
  const read = known.get(raw) ?? (raw.startsWith("0x06") ? frameOf(raw) : ordinaryOf(raw));
  known.set(raw, read);
  return read;
};
/** One that a key signed, as a node writes it. */
const wireOrdinary = (hash: string, raw: Hex.Hex) => {
  const { nonce = 0, to = null, value = 0n, data = "0x", gas = 0n } = parseTransaction(raw);
  return {
    type: "0x2",
    hash,
    chainId: hex(CHAIN),
    nonce: hex(nonce),
    from: alice.address,
    to,
    value: hex(value),
    input: data,
    gas: hex(gas),
    maxFeePerGas: "0x1",
    maxPriorityFeePerGas: "0x1",
    accessList: [],
    yParity: "0x0",
    v: "0x0",
    r: "0x1",
    s: "0x1",
  };
};

/** What another program sent: as a node writes it, but for what every transaction has. */
export type Other = Readonly<Record<string, unknown>>;
/** A frame transaction with one call. */
export const framed = (to: Address.Address, value: bigint): Other => ({
  type: "0x6",
  frames: [
    {
      mode: "0x2",
      flags: "0x0",
      target: to,
      executionGas: "0x1",
      stateGas: "0x0",
      value: hex(value),
      data: "0x",
    },
  ],
  maxFee: "0x1",
  maxPriorityFeePerGas: "0x1",
  blobVersionedHashes: [],
});
const ANOTHER = framed(at("ee"), 77n);
export const hashOfOther = (nonce: number) =>
  `0x${nonce.toString(16).padStart(64, "f")}` as Hash.Hash;
const wireOther = (nonce: number, other: Other) => ({
  hash: hashOfOther(nonce),
  chainId: hex(CHAIN),
  nonce: hex(nonce),
  from: alice.address,
  ...other,
});

export const make = ({
  does = () => PLAIN,
  nonce = 0,
  chainId = CHAIN,
  simulates,
  countsPool = true,
  evicts = true,
  behind = () => 0,
  prunes = false,
}: Options = {}) => {
  const chain = MockChain.make({ length: 10, chainId });
  const pool = new Map<string, Hex.Hex>();
  const mined = new Map<string, { raw: Hex.Hex; block: Block.Head }>();
  type Answer = Effect.Effect<unknown, Transport.Error>;
  const scripted: Array<readonly [method: string, (answer: Answer) => Answer]> = [];
  let later = false;
  let silent = false;
  let refuses: { readonly code: number; readonly message: string } | undefined;
  const requests: Array<readonly [method: string, params: ReadonlyArray<any>]> = [];
  let simulations = 0;
  let count = nonce;
  /** What the node took in its pool, and what each one took the place of, in order. */
  const accepted: Array<{ readonly raw: Hex.Hex; readonly instead: Hex.Hex | undefined }> = [];

  const nonceOf = (raw: Hex.Hex) => readOf(raw).nonce;
  /**
   * The nonces another program used. After a reorg, what it sent there is mined again. The code of
   * the account may use one too, and then no transaction has it.
   */
  const others = new Map<number, Other | "code">();
  /** The block in which each nonce was used, and when each block was mined. */
  const usedIn = new Map<number, bigint>();
  const minedAt = new Map<bigint, number>();
  /** Whether the time of a transaction is over at a block. */
  const isPast = (raw: Hex.Hex, { timestamp } = chain.at()) => {
    const { until } = readOf(raw);
    return until !== undefined && timestamp > until;
  };
  /** Those of the pool a block can take, nothing missing below them, and the count after it. */
  const ready = (isMined = false) => {
    const found: Array<readonly [hash: string, raw: Hex.Hex]> = [];
    for (let nonce = count; ; nonce += 1) {
      if (others.has(nonce)) continue;
      const next = [...pool].find(([, raw]) => nonceOf(raw) === nonce && !(isMined && isPast(raw)));
      if (next === undefined) return { found, next: nonce };
      found.push(next);
    }
  };
  /** What a block left behind is in the pool no more. */
  const clean = () => {
    for (const [hash, raw] of pool) {
      if (nonceOf(raw) < count || (evicts && isPast(raw))) pool.delete(hash);
    }
  };
  /** One more block, after which the count is `next`. */
  const counted = (next: number, now = Number.NEGATIVE_INFINITY) => {
    const { number } = chain.at();
    for (let nonce = count; nonce < next; nonce += 1) usedIn.set(nonce, number);
    minedAt.set(number, now);
    count = next;
    clean();
  };
  /** The count of the account after a block. */
  const countAt = (block: bigint) => {
    let at = nonce;
    while (at < count && usedIn.get(at)! <= block) at += 1;
    return at;
  };
  /** Where a transaction is. */
  const placeOf = (block?: Block.Head, index = 0) => ({
    blockHash: block?.hash ?? null,
    blockNumber: block === undefined ? null : hex(block.number),
    transactionIndex: block === undefined ? null : hex(index),
  });
  /** The transactions of a block, as the node writes them. */
  const transactionsOf = (block: bigint) => {
    const place = chain.at(Number(block));
    return [...usedIn]
      .filter(([nonce, at]) => at === block && nonce < count)
      .flatMap(([nonce]): ReadonlyArray<object> => {
        const other = others.get(nonce);
        if (other !== undefined) return other === "code" ? [] : [wireOther(nonce, other)];
        const own = [...mined].find(([, { raw }]) => nonceOf(raw) === nonce);
        return own === undefined ? [] : [wireOf(own[0], own[1].raw)];
      })
      .map((transaction, index) => ({ ...transaction, ...placeOf(place, index) }));
  };

  /** What a receipt has of a transaction whose frames ended so. */
  const receiptWith = (hash: string, block: Block.Head, statuses?: ReadonlyArray<number>) => ({
    type: statuses === undefined ? "0x2" : "0x6",
    status: statuses?.includes(0) ? "0x0" : "0x1",
    transactionHash: hash,
    transactionIndex: "0x0",
    blockHash: block.hash,
    blockNumber: hex(block.number),
    from: alice.address,
    to: null,
    contractAddress: null,
    cumulativeGasUsed: "0xc68c",
    gasUsed: "0xc68c",
    effectiveGasPrice: "0x7",
    logs: [],
    logsBloom: `0x${"00".repeat(256)}`,
    ...(statuses !== undefined && {
      payer: alice.address,
      frameReceipts: statuses.map((status) => ({
        status: hex(status),
        gasUsed: "0xbb8",
        executionGasUsed: "0xbb8",
        stateGasUsed: "0x0",
        logs: [],
      })),
    }),
  });
  const receiptOf = (hash: string, { raw, block }: { raw: Hex.Hex; block: Block.Head }) => {
    if (!raw.startsWith("0x06")) {
      const { to } = parseTransaction(raw);
      const isReverted = !("execution" in does(Address.makeUnsafe(to!)));
      return { ...receiptWith(hash, block), ...(isReverted && { status: "0x0" }) };
    }
    const { proofs, frames, sender } = ok(FrameTx.parseResult(raw));
    let broken = false;
    const statuses = frames.map((frame, index) => {
      const joined = frame.atomic || frames[index - 1]?.atomic === true;
      if (!joined) broken = false;
      if (broken) return 2;
      const done = frame.mode === "verify" ? PLAIN : does(frame.target ?? sender);
      if ("execution" in done) return 1;
      broken = joined;
      return 0;
    });
    return { ...receiptWith(hash, block, [...proofs.map(() => 1), ...statuses]), from: sender };
  };
  /** What another program sent, by its hash, and the block it is in. */
  const otherOf = (hash: string, head: bigint) => {
    const [nonce, other] = [...others].find(([nonce]) => hashOfOther(nonce) === hash) ?? [0];
    const at = usedIn.get(nonce);
    if (other === undefined || other === "code") return undefined;
    if (nonce >= count || at === undefined || at > head) return undefined;
    return { nonce, other, block: chain.at(Number(at)) };
  };

  /** The last block the node that answers has, and whether it is the first one. */
  const seenBy = (late: number, now: number) => {
    let { number } = chain.at();
    while (late > 0 && (minedAt.get(number) ?? Number.NEGATIVE_INFINITY) + late > now) number -= 1n;
    return number;
  };
  const answer = (method: string, params: ReadonlyArray<any>, now: number): unknown => {
    const late = method === "eth_sendRawTransaction" ? 0 : behind(method, params);
    const head = seenBy(late, now);
    const hasPool = late === 0;
    switch (method) {
      case "eth_getTransactionCount": {
        const [, block = "latest"] = params;
        if (block === "pending" && hasPool && countsPool) return hex(ready().next);
        if (block === "pending" || block === "latest") return hex(countAt(head));
        if (BigInt(block) > head) return refusal("header not found");
        if (prunes && BigInt(block) < head) return refusal("missing trie node: state is pruned");
        return hex(countAt(BigInt(block)));
      }
      case "eth_blockNumber":
        return hex(head);
      case "eth_getCode":
        return "0x60";
      case "eth_estimateGas":
        return "0x5208";
      case "eth_maxPriorityFeePerGas":
        return "0x5f5e100";
      case "eth_getBlockByNumber": {
        const number = params[0] === "latest" ? head : BigInt(params[0]);
        const block = number > head ? null : chain.answer(method, [hex(number)]);
        if (block === null) return null;
        const transactions = params[1] === true ? transactionsOf(number) : [];
        return { ...block, baseFeePerGas: "0x3b9aca00", transactions };
      }
      case "eth_simulateV1":
        if ((simulations += 1) > MOST) throw new Error("a send prepares its transaction for ever");
        return params[0].blockStateCalls.map(({ calls }: any) =>
          simulated(
            chain.wireAt(),
            // what a node has left is what it gives, and it does not say so
            calls.map((call: any) =>
              simulates === "less" && call.gas !== undefined ? { ...call, gas: "0x5208" } : call,
            ),
            does,
          ),
        );
      case "eth_getTransactionByHash": {
        const found = mined.get(params[0]);
        const isSeen = found !== undefined && found.block.number <= head;
        const raw = isSeen ? found.raw : hasPool ? pool.get(params[0]) : undefined;
        const theirs = otherOf(params[0], head);
        if (theirs !== undefined) {
          return { ...wireOther(theirs.nonce, theirs.other), ...placeOf(theirs.block) };
        }
        if (raw === undefined) return null;
        const { maxFee, ...rest } = { maxFee: undefined, ...wireOf(params[0], raw) };
        const place = placeOf(isSeen ? found.block : undefined);
        return { ...rest, ...place, [later ? "maxCost" : "maxFee"]: maxFee };
      }
      case "eth_getTransactionReceipt": {
        const found = mined.get(params[0]);
        const theirs = otherOf(params[0], head);
        if (theirs !== undefined) {
          const { frames } = theirs.other as { frames?: ReadonlyArray<unknown> };
          return receiptWith(
            params[0],
            theirs.block,
            frames?.map(() => 1),
          );
        }
        return found === undefined || found.block.number > head
          ? null
          : receiptOf(params[0], found);
      }
      case "eth_sendRawTransaction": {
        const raw = params[0] as Hex.Hex;
        const { nonce, hash } = readOf(raw);
        if (pool.has(hash)) return refusal("already known");
        if (isPast(raw)) return refusal("invalid frame execution: expiry deadline passed");
        if (nonce < count || others.has(nonce))
          return refusal(`nonce too low: next nonce ${count}, tx nonce ${nonce}`);
        // each client takes a frame transaction at the next nonce of its account alone
        if (raw.startsWith("0x06") && nonce > count)
          return refusal(`nonce too high: address ${alice.address}, tx: ${nonce} state: ${count}`);
        // one at a nonce: the last one takes the place of the one before it
        const other = [...pool].find(([, each]) => nonceOf(each) === nonce);
        if (other !== undefined) {
          if (readOf(raw).pays < readOf(other[1]).pays)
            return refusal("replacement transaction underpriced");
          pool.delete(other[0]);
        }
        accepted.push({ raw, instead: other?.[1] });
        pool.set(hash, raw);
        return hash;
      }
      default:
        return chain.answer(method, params);
    }
  };

  const node = {
    requests,
    accepted,
    /** The nonce it has nothing at: what is above it waits. */
    expects: () => ready().next,
    /** How many transactions of the account are mined. */
    mines: () => count,
    /** The time of the last block, in seconds. */
    time: () => Number(chain.at().timestamp),
    /** The nonce and the hash of each transaction the node was sent, in order. */
    sent: () => node.asked("eth_sendRawTransaction").map(([raw]) => readOf(raw)),
    /** The bytes that are in a block, by their hash. */
    mined: (): ReadonlyMap<string, Hex.Hex> =>
      new Map([...mined].map(([hash, { raw }]) => [hash, raw])),
    /** The requests of a method, by their params. */
    asked: (method: string) =>
      requests.filter(([name]) => name === method).map(([, params]) => params),
    /** The transactions the node took, in order. */
    taken: () =>
      node.asked("eth_sendRawTransaction").map(([raw]) => ok(FrameTx.parseResult(raw as Hex.Hex))),
    /** What becomes of the next request of a method, of its answer: one for each. */
    next: (method: string, becomes: (answer: Answer) => Answer) =>
      void scripted.push([method, becomes]),
    /** The next transactions are refused, one for each. */
    refuse: (refusal: { readonly code: number; readonly message: string }) =>
      node.next("eth_sendRawTransaction", () => Effect.fail(RpcError.fromWire(refusal))),
    /** From now on, every transaction is refused, or taken again with nothing given. */
    refuseAll: (refusal?: { readonly code: number; readonly message: string }) =>
      void (refuses = refusal),
    /** The next transaction is taken, and its answer is lost. */
    lose: () =>
      node.next("eth_sendRawTransaction", (answer) => Effect.andThen(answer, Effect.fail(silence))),
    /** Nothing that was to become of a request does any more. */
    settle: () => void (scripted.length = 0),
    /** Whether what it is asked is answered. What arrives in between is taken all the same. */
    answers: (does: boolean) => void (silent = !does),
    /** From now on, a field of a transaction has the name of a later text. */
    rename: () => void (later = true),
    /** One more block, with every transaction that waits, at a time of the clock. */
    mine: (now?: number) => {
      chain.mine();
      const { found, next } = ready(true);
      for (const [hash, raw] of found) mined.set(hash, { raw, block: chain.at() });
      counted(next, now);
    },
    /** One more block, with none of what waits: it is full of others. */
    mineFull: (now?: number) => {
      chain.mine();
      counted(count, now);
    },
    /**
     * One more block, in which another program used the next nonce of the account: with a
     * transaction, which pays 77 to 0xee…, or through the code of the account.
     */
    mineAnother: (now?: number, by: Other | "code" = ANOTHER) => {
      chain.mine();
      others.set(count, by);
      counted(count + 1, now);
    },
    /** The last ones that were mined are in no block again, and the node forgot them. */
    reorganize: (depth = 1) => {
      count = Math.max(nonce, count - depth);
      for (const [hash, { raw }] of mined) if (nonceOf(raw) >= count) mined.delete(hash);
    },
    /**
     * A fork: other blocks take the place of the last ones. What they use the nonces with that were
     * used there is drawn for each: these bytes, what another program sent, or nothing, and then
     * those above it are free too. What was left behind and is in no block waits again.
     */
    fork: (depth: number, drawn: (nonce: number) => Hex.Hex | "another" | undefined) => {
      const end = chain.at().number;
      const at = end - BigInt(depth);
      const kept = countAt(at);
      const until = count;
      chain.reorg(depth);
      const back = [...mined].filter(([, { raw }]) => nonceOf(raw) >= kept);
      for (const [hash] of back) mined.delete(hash);
      count = kept;
      const place = chain.at(Number(at + 1n));
      while (count < until) {
        const found = drawn(count);
        const had = others.get(count);
        others.delete(count);
        if (found === undefined) break;
        if (found === "another") others.set(count, had ?? ANOTHER);
        else mined.set(readOf(found).hash, { raw: found, block: place });
        usedIn.set(count, place.number);
        count += 1;
      }
      for (let nonce = count; nonce < until; nonce += 1) others.delete(nonce);
      for (const [hash, { raw }] of back) if (!mined.has(hash)) pool.set(hash, raw);
      clean();
      for (const [hash] of pool) if (mined.has(hash)) pool.delete(hash);
    },
    /** The node has these bytes again. */
    restore: (raw: Hex.Hex) => void pool.set(readOf(raw).hash, raw),
    /** The node forgets what waits. */
    forget: () => pool.clear(),
    chain,
    waiting: () => [...pool.keys()] as ReadonlyArray<Hash.Hash>,
    transport: Transport.Transport.of({
      request: (method, params) =>
        Effect.suspend(() => {
          requests.push([method, params as ReadonlyArray<unknown>]);
          const answered: Answer =
            method === "eth_simulateV1" && simulates === "nothing"
              ? Effect.fail(
                  RpcError.fromWire({
                    code: -32601,
                    message: "the method eth_simulateV1 does not exist",
                  }),
                )
              : Effect.flatMap(Clock.currentTimeMillis, (now) => {
                  const given = answer(method, params as ReadonlyArray<unknown>, now);
                  return given instanceof RpcError.RpcError
                    ? Effect.fail(given)
                    : Effect.succeed(given);
                });
          if (refuses !== undefined && method === "eth_sendRawTransaction") {
            return Effect.fail(RpcError.fromWire(refuses));
          }
          if (silent) return Effect.andThen(answered, Effect.fail(silence));
          const at = scripted.findIndex(([name]) => name === method);
          return at === -1 ? answered : scripted.splice(at, 1)[0]![1](answered);
        }),
    }),
    /** Runs a program over the node, whose blocks are looked for every few milliseconds. */
    provide: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.provideService(Transport.Transport, node.transport),
        Effect.provideService(Block.Interval, "5 millis"),
      ),
  };
  return node;
};

/** The same node as another program reaches it, or this one after a reload: nothing is shared. */
export const anew = (node: Node): Node => ({
  ...node,
  provide: (effect) =>
    effect.pipe(
      Effect.provideService(Transport.Transport, Transport.Transport.of({ ...node.transport })),
      Effect.provideService(Block.Interval, "5 millis"),
    ),
});

export type Node = ReturnType<typeof make>;
