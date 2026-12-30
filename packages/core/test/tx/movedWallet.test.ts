/**
 * What becomes of a payment, read through a wallet given for no chain while its user moves it. The same
 * account is on every chain, with a nonce of its own on each: what the next chain says of that nonce says
 * nothing of this payment, and whoever is told that it is over pays again.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Option, Redacted, Result, Stream } from "effect";
import { TestClock } from "effect/testing";
import { RAN } from "../../src/erc4337/operation/logs.ts";
import { fateOf } from "../../src/erc4337/operation/fate.ts";
import { EntryPoint } from "../../src/erc4337.ts";
import {
  type Address,
  Block,
  Call,
  Eip1193,
  Hash,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { contentOf } from "../../src/internal/content.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import * as MockChain from "../harness/mockChain.ts";
import { type Executed, history } from "../safe/around.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const hashOf = (byte: number) => `0x${byte.toString(16).padStart(2, "0").repeat(32)}` as Hash.Hash;
const hex = (value: number) => `0x${value.toString(16)}`;
const word = (value: number | bigint) => value.toString(16).padStart(64, "0");

/** What a node answers with, or throws as it refuses. */
type Answer = (method: string, params: ReadonlyArray<any>) => unknown;

/** The answers of a wallet that are of the next chain: from one of them on, and before another. */
type Away = readonly [from: number, to: number];

/** A wallet whose user moves it to the next chain, and back, between two of its answers. */
const walletOver = (here: Answer, there: Answer, [from, to]: Away) => {
  let answers = 0;
  const provider: Eip1193.Provider = {
    request: ({ method, params }) => {
      const at = answers++;
      const node = at >= from && at < to ? there : here;
      return new Promise((resolve) => resolve(node(method, (params ?? []) as ReadonlyArray<any>)));
    },
    on: () => undefined,
    removeListener: () => undefined,
  };
  return { provider, answers: () => answers };
};

const refuses = (method: string): never => {
  // as a wallet rejects
  throw { code: -32601, message: `the method ${method} does not exist` };
};

/** Every way to be away for a while, that starts at one of the first `most` answers. */
const visits = (most: number): ReadonlyArray<Away> =>
  Array.from({ length: most }, (_, from) => from).flatMap((from) =>
    [1, 2, 3, 5, 8, 13, 21, Infinity].map((answers): Away => [from, from + answers]),
  );

const named = ([from, to]: Away) => `away from ${from} to ${to}`;

describe("a wait, through a wallet that its user moves", { concurrent: true }, () => {
  const SENT = hashOf(0xaa);
  const OTHER = hashOf(0xbb);

  const transaction = (hash: Hash.Hash, value: string, block?: MockChain.WireBlock) => ({
    hash,
    from: alice,
    to: bob,
    nonce: hex(5),
    gas: "0x5208",
    gasPrice: "0x1",
    value,
    input: "0x",
    blockHash: block?.hash ?? null,
    blockNumber: block?.number ?? null,
    transactionIndex: block === undefined ? null : "0x0",
    r: "0x1",
    s: "0x1",
  });

  const receipt = (hash: Hash.Hash, block: MockChain.WireBlock) => ({
    transactionHash: hash,
    transactionIndex: "0x0",
    blockHash: block.hash,
    blockNumber: block.number,
    from: alice,
    to: bob,
    cumulativeGasUsed: "0x5208",
    gasUsed: "0x5208",
    logs: [],
    logsBloom: "0x",
    status: "0x1",
  });

  /** The node of a chain that knows one transaction of alice, at her nonce 5. */
  const nodeOf = (chainId: number, length: number, hash: Hash.Hash, value: string) => {
    const chain = MockChain.make({ length, chainId });
    let mined: MockChain.WireBlock | undefined;
    const answer: Answer = (method, params) => {
      const [first, second] = params;
      switch (method) {
        case "eth_getTransactionReceipt":
          return first === hash && mined ? receipt(hash, mined) : null;
        case "eth_getTransactionByHash":
          return first === hash ? transaction(hash, value, mined) : null;
        case "eth_getTransactionCount": {
          const isAt = mined && !(Number(second) < Number(mined.number));
          return hex(isAt ? 6 : 5);
        }
        case "eth_getBlockByNumber": {
          const at = first === "finalized" ? "latest" : first;
          const block = chain.answer(method, [at, second]) as MockChain.WireBlock | null;
          const transactions =
            mined && block?.hash === mined.hash ? [transaction(hash, value, mined)] : [];
          return block && second === true ? { ...block, transactions } : block;
        }
        case "eth_chainId":
        case "eth_blockNumber":
        case "eth_getBlockByHash":
          return chain.answer(method, params);
        default:
          return refuses(method);
      }
    };
    const mine = () => {
      chain.mine();
      mined ??= chain.wireAt();
    };
    return { chain, answer, mine };
  };

  /** Where the payment is on its way, and the next chain, where alice paid somebody else. */
  const chains = () => {
    const one = nodeOf(1, 3, SENT, "0x1");
    const ten = nodeOf(10, 60, OTHER, "0x2");
    ten.mine();
    ten.chain.mine(30);
    return { one, ten };
  };

  const pending: Tx.Transactions = {
    _tag: "Transactions",
    hashes: [SENT],
    from: alice,
    chainId: 1,
    nonces: [5],
    contents: [contentOf({ to: bob, value: 1n, data: "0x" })],
  };

  /** Lets what is in memory answer. */
  const settle = Effect.forEach(Array.from({ length: 40 }), () =>
    Effect.andThen(
      Effect.promise(() => Promise.resolve()),
      Effect.yieldNow,
    ),
  );

  /** Blocks a second apart on both chains, until the wait is over: the payment is in the 25th. */
  const over = <A, E>(
    { one, ten }: ReturnType<typeof chains>,
    waiting: Fiber.Fiber<A, E>,
  ): Effect.Effect<Exit.Exit<A, E>> =>
    Effect.gen(function* () {
      yield* settle;
      for (let block = 1; block <= 60 && waiting.pollUnsafe() === undefined; block++) {
        if (block === 25) one.mine();
        else one.chain.mine();
        ten.chain.mine();
        yield* TestClock.adjust("1 second");
        yield* settle;
      }
      const exit = waiting.pollUnsafe();
      assert(exit, "the wait is not over");
      return exit;
    });

  const through = (provider: Eip1193.Provider) =>
    Effect.provide(Layer.merge(Eip1193.bare(provider), Layer.succeed(Block.Interval)("1 second")), {
      local: true,
    });

  /** What a wait ends with that is told of the move. */
  const isMoved = (error: unknown) =>
    (error instanceof TransportError.TransportError && error.reason._tag === "WrongChain") ||
    error instanceof Transport.UnknownChain;

  it.effect("fails, and says where the wallet is", () =>
    Effect.gen(function* () {
      const both = chains();
      // it is moved once the wait is under way
      const { provider } = walletOver(both.one.answer, both.ten.answer, [30, Infinity]);
      const exit = yield* Effect.forkChild(Tx.wait(pending)).pipe(
        Effect.flatMap((waiting) => over(both, waiting)),
        through(provider),
      );
      const error = Option.getOrThrow(Exit.findErrorOption(exit));
      assert(error instanceof TransportError.TransportError);
      assert.deepStrictEqual(error.reason, { _tag: "WrongChain", expected: 1, actual: 10 });
      assert.strictEqual(
        error.message,
        "What is asked is on chain 1, and the wallet is on chain 10",
      );
    }),
  );

  for (const [what, wait] of [
    ["what was submitted", Tx.wait(pending, { confirmations: 3 })],
    ["a hash alone", Effect.map(Tx.wait(SENT, { confirmations: 3 }), (receipt) => [receipt])],
  ] as const) {
    it.effect(`${what}: moved after any answer, and back after any other, it is never over`, () =>
      Effect.gen(function* () {
        const ends = { mined: 0, moved: 0 };
        for (const away of visits(30)) {
          const both = chains();
          // the first answer says the chain of a hash alone: it is the one it is waited for on
          if (what === "a hash alone" && away[0] === 0) continue;
          const { provider } = walletOver(both.one.answer, both.ten.answer, away);
          const exit = yield* Effect.forkChild(wait).pipe(
            Effect.flatMap((waiting) => over(both, waiting)),
            through(provider),
          );
          if (Exit.isSuccess(exit)) {
            ends.mined++;
            const [mined] = exit.value;
            assert(mined?.transactionHash === SENT);
            // as deep as asked on its own chain, and not on a longer one
            const above = both.one.chain.at().number - mined.blockNumber;
            assert.isAtLeast(Number(above), 2, named(away));
          } else {
            ends.moved++;
            const error = Option.getOrThrow(Exit.findErrorOption(exit));
            assert.isTrue(isMoved(error), `${named(away)}: ${String(error)}`);
          }
        }
        assert.isAbove(ends.moved, 100);
      }),
    );
  }

  it.effect("the blocks of a program follow the wallet, beside a wait that does not", () =>
    Effect.gen(function* () {
      const both = chains();
      const { provider } = walletOver(both.one.answer, both.ten.answer, [30, Infinity]);
      const seen: Array<bigint> = [];
      yield* Effect.gen(function* () {
        // the wait starts first: it is the one that starts the stream
        const waiting = yield* Effect.forkChild(Effect.exit(Tx.wait(pending)));
        yield* settle;
        const watching = yield* Effect.forkChild(
          Stream.runForEach(Block.watch, ({ number }) => Effect.sync(() => seen.push(number))),
        );
        const exit = yield* over(both, waiting);
        assert.isTrue(Exit.isSuccess(exit) && Exit.isFailure(exit.value));
        both.ten.chain.mine();
        yield* TestClock.adjust("1 second");
        yield* settle;
        assert.isUndefined(watching.pollUnsafe(), "the blocks go on");
        assert.strictEqual(seen.at(-1), both.ten.chain.at().number);
      }).pipe(through(provider));
    }),
  );
});

interface Tagged {
  readonly _tag: string;
}

describe("a Safe and a smart account, through a wallet that its user moves", () => {
  const safe = `0x${"5a".repeat(20)}` as Address.Address;
  const key = Redacted.make(`0x${"11".repeat(32)}` as const);
  const ID = Hash.keccak256Utf8("a transaction of the Safe");

  /** The node of a chain that has the Safe, and what the Safe ran there since block 500. */
  const nodeOf = (chainId: number, latest: number, ran: ReadonlyArray<Hash.Hash>): Answer => {
    const executions: ReadonlyArray<Executed> = [
      ...Array.from({ length: 7 }, (_, at) => ({
        of: Hash.keccak256Utf8(`before ${at}`),
        block: 10 + at,
      })),
      ...ran.map((of, at) => ({ of, block: 501 + at })),
    ];
    const known = history(safe, latest, executions);
    return (method, params) => {
      if (method === "eth_chainId") return hex(chainId);
      if (method !== "eth_call") return known({ call: method, params });
      const data = String(params[0].data ?? params[0].input);
      switch (data.slice(0, 10)) {
        // VERSION
        case "0xffa1ad74":
          return `0x${word(32)}${word(5)}${Buffer.from("1.4.1").toString("hex").padEnd(64, "0")}`;
        // getThreshold
        case "0xe75235b8":
          return `0x${word(2)}`;
        // getOwners
        case "0xa0e67e2b":
          return `0x${word(32)}${word(2)}${word(BigInt(alice))}${word(BigInt(bob))}`;
        // nonce
        case "0xaffed0e0":
          return `0x${word(executions.length)}`;
        // approvedHashes
        case "0x7d832974":
          return `0x${word(0)}`;
        default:
          return refuses(method);
      }
    };
  };

  const pending: Tx.Handle = {
    _tag: "Handle",
    kind: "safe",
    id: `${ID}.7.500-7`,
    from: safe,
    chainId: 1,
  };

  const here = nodeOf(1, 520, []);
  const there = nodeOf(10, 9_000, [Hash.keccak256Utf8("another one")]);

  const status = Signer.Sender.use((sender) => sender.status(pending)).pipe(
    Effect.provide(Safe.signer(safe).pipe(Layer.provide(Signer.privateKey(key))), { local: true }),
  );

  const through = (provider: Eip1193.Provider) =>
    Effect.provide(Layer.mergeAll(Eip1193.bare(provider), Call.direct, SafeQueue.memory), {
      local: true,
    });

  /** The name of a status, or of why there is none. */
  const said = <R>(asked: Effect.Effect<Tagged, Tagged, R>) =>
    Effect.match(asked, { onSuccess: ({ _tag }) => _tag, onFailure: ({ _tag }) => _tag });

  it.effect("the Safe did something else on the next chain: its own handle is not dropped", () =>
    Effect.gen(function* () {
      // on that chain alone, it would be
      const alone = walletOver(there, there, [0, 0]);
      const dropped = yield* Signer.Sender.use((sender) =>
        sender.status({ ...pending, chainId: 10 }),
      ).pipe(
        Effect.provide(Safe.signer(safe).pipe(Layer.provide(Signer.privateKey(key)))),
        through(alone.provider),
      );
      assert.strictEqual(dropped._tag, "Dropped");

      const ends = new Set<string>();
      for (const away of visits(12)) {
        const { provider } = walletOver(here, there, away);
        for (const asked of [said(status), said(Safe.status(pending))]) {
          const tag = yield* asked.pipe(through(provider));
          ends.add(tag);
          assert.notInclude(["Dropped", "Replaced", "NonceUsed"], tag, named(away));
        }
      }
      // the wallet stayed, or was moved: at first, or once it was asked
      assert.includeMembers(
        [...ends],
        ["Pending", "Missing", "TransportUnknownChain", "TransportError"],
      );
    }),
  );

  it.effect("the account ran something else on the next chain: its operation is not over", () =>
    Effect.gen(function* () {
      const entryPoint = EntryPoint.v07;
      const other = hashOf(0x22);
      const nodeWith =
        (chainId: number, next: number, logs: ReadonlyArray<unknown>): Answer =>
        (method) => {
          switch (method) {
            case "eth_chainId":
              return hex(chainId);
            case "eth_blockNumber":
              return "0x64";
            case "eth_call":
              return `0x${word(next)}`;
            case "eth_getLogs":
              return logs;
            default:
              return refuses(method);
          }
        };
      const log = {
        address: entryPoint.address,
        topics: [RAN, other, `0x${word(BigInt(alice))}`, `0x${word(0)}`],
        data: `0x${word(3)}${word(1)}${word(0)}${word(0)}`,
        blockNumber: "0x50",
        blockHash: hashOf(0x33),
        transactionHash: hashOf(0x44),
        transactionIndex: "0x0",
        logIndex: "0x0",
        removed: false,
      };
      const given = {
        chainId: 1,
        entryPoint,
        sender: alice,
        nonce: 3n,
        hash: hashOf(0x11),
        since: 100n,
        deploys: false,
      };
      const open = nodeWith(1, 3, []);
      const used = nodeWith(10, 4, [log]);
      const alone = yield* fateOf({ ...given, chainId: 10 }).pipe(
        through(walletOver(used, used, [0, 0]).provider),
      );
      assert.strictEqual(alone._tag, "over");
      for (const away of visits(12)) {
        const { provider } = walletOver(open, used, away);
        const said = yield* Effect.result(fateOf(given)).pipe(through(provider));
        if (Result.isSuccess(said)) assert.strictEqual(said.success._tag, "open", named(away));
        else assert.include(["TransportError", "SignerError"], said.failure._tag, named(away));
      }
    }),
  );
});
