import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Erc20, Revert, RpcError, Transport, Tx } from "../../src/index.ts";
import { alice, bob, made, word } from "./simulate/kit.ts";

// A call that burns all the gas it is given: the `assert` of Solidity before 0.8, which USDT has.
// A node runs the calls of one `eth_simulateV1` on the gas of one block, so the next has none.

/** What the calls to an address do: how much gas they use, and how they fail. */
const does = {
  pays: { to: bob, uses: 21_000n },
  /** A whole transaction, and more: two of them do not fit in a block. */
  fills: { to: made(1), uses: 40_000_000n },
  reverts: { to: made(2), uses: 30_000n, error: { code: 3, message: "execution reverted" } },
  burns: {
    to: made(3),
    uses: undefined,
    error: { code: -32015, message: "invalid opcode: INVALID" },
  },
  /** It never ends, whatever the gas. */
  loops: { to: made(4), uses: undefined, error: { code: -32015, message: "out of gas" } },
} as const;

type Does = keyof typeof does;

const callsOf = (...all: ReadonlyArray<Does>) => all.map((name) => ({ to: does[name].to }));

/** The gas that the node gives to the calls of one request, as Geth does. */
const CAP = 50_000_000n;

const refusal = "err: intrinsic gas too low: have 0, want 21000 (supplied gas 0)";

const zeros = (bytes: number) => `0x${"00".repeat(bytes)}`;
const block = {
  ...Object.fromEntries(
    ["hash", "parentHash", "sha3Uncles", "stateRoot", "transactionsRoot", "receiptsRoot"].map(
      (name) => [name, zeros(32)],
    ),
  ),
  miner: zeros(20),
  logsBloom: null,
  number: "0x1",
  gasLimit: `0x${(60_000_000).toString(16)}`,
  gasUsed: "0x0",
  timestamp: "0x0",
  extraData: "0x",
  size: "0x0",
  uncles: [],
  transactions: [],
  baseFeePerGas: "0x64",
};

const fails = (code: number, message: string) => Effect.fail(RpcError.fromWire({ code, message }));

/** What `eth_simulateV1` answers for calls, each run on the gas that is left. */
const simulated = (calls: ReadonlyArray<{ readonly to?: string }>, gasLimit = 60_000_000n) => {
  let left = gasLimit < CAP ? gasLimit : CAP;
  const done: Array<object> = [];
  for (const { to } of calls) {
    if (left < 21_000n) return fails(-38013, refusal);
    const { uses = left, ...what } = Object.values(does).find(
      (each) => each.to === to?.toLowerCase(),
    ) ?? {
      uses: 21_000n,
    };
    const lacks = uses > left;
    const used = lacks ? left : uses;
    const error = lacks ? { code: -32015, message: "out of gas" } : "error" in what && what.error;
    left -= used;
    done.push({
      status: error ? "0x0" : "0x1",
      returnData: "0x",
      gasUsed: `0x${used.toString(16)}`,
      logs: [],
      ...(error && { error }),
    });
  }
  return Effect.succeed([{ ...block, gasLimit: `0x${gasLimit.toString(16)}`, calls: done }]);
};

/** A node that answers as a test says, and runs several calls on one block. */
const node = (
  answers: Readonly<
    Record<string, (params: any, times: number) => Effect.Effect<unknown, Transport.Error>>
  > = {},
) => {
  const asked: Array<string> = [];
  const all: typeof answers = {
    eth_getBlockByNumber: () => Effect.succeed(block),
    eth_maxPriorityFeePerGas: () => Effect.succeed("0xa"),
    eth_simulateV1: ([{ blockStateCalls }]) => simulated(blockStateCalls[0].calls),
    ...answers,
  };
  const times = (method: string) => asked.filter((each) => each === method).length;
  return {
    times,
    provide: Effect.provideService(
      Transport.Transport,
      Transport.Transport.of({
        request: (method, params) => {
          asked.push(method);
          return all[method]?.(params, times(method)) ?? fails(-32601, `no method ${method}`);
        },
      }),
    ),
  };
};

type Calls = ReturnType<typeof callsOf>;

/** What runs several calls in one block, and how many times it asks for all of it. */
const ways = {
  "Tx.simulate": {
    run: (calls: Calls) => Effect.asVoid(Tx.simulate(calls, { from: alice, method: "simulateV1" })),
    rounds: 1,
  },
  "Tx.estimate": {
    run: (calls: Calls) => Effect.asVoid(Tx.estimate(calls, { from: alice })),
    // the second time, with an account that can pay
    rounds: 2,
  },
};

describe("one of several calls burns all the gas", () => {
  for (const [name, { run, rounds }] of Object.entries(ways)) {
    it.effect(`${name} names it, wherever it is`, () =>
      Effect.gen(function* () {
        for (let count = 1; count <= 9; count++) {
          for (let at = 0; at < count; at++) {
            const answering = node({
              eth_estimateGas: () => fails(-32000, "invalid opcode: INVALID"),
            });
            const all = Array.from({ length: count }, (_, index) =>
              index === at ? "burns" : "pays",
            );
            const error = yield* Effect.flip(run(callsOf(...(all as ReadonlyArray<Does>)))).pipe(
              answering.provide,
            );
            const which = `${at} of ${count}`;
            assert.instanceOf(error, Tx.Reverted, which);
            assert.strictEqual(error.call, at, which);
            assert.instanceOf(error.reason, Revert.Unknown, which);
            assert.strictEqual(error.cause?.message, "invalid opcode: INVALID", which);
            assert.isAtMost(
              answering.times("eth_simulateV1"),
              rounds * (1 + Math.ceil(Math.log2(count))),
              which,
            );
          }
        }
      }),
    );

    it.effect(`${name} names one that reverts before it`, () =>
      Effect.gen(function* () {
        for (const [calls, call] of [
          [callsOf("pays", "reverts", "burns", "pays"), 1],
          // the half that is asked for ends with a call that succeeds
          [callsOf("reverts", "pays", "burns", "pays"), 0],
        ] as const) {
          const error = yield* Effect.flip(run(calls)).pipe(node().provide);
          assert.instanceOf(error, Tx.Reverted);
          assert.strictEqual(error.call, call);
          assert.isUndefined(error.cause);
        }
      }),
    );

    it.effect(
      `${name} names one that never ends, once it had all that a transaction can have`,
      () =>
        Effect.gen(function* () {
          const fails = (blockGas: bigint, ...calls: ReadonlyArray<Does>) => {
            const { provide } = node({
              eth_simulateV1: ([{ blockStateCalls }]) =>
                simulated(blockStateCalls[0].calls, blockGas),
            });
            return Effect.flip(run(callsOf(...calls))).pipe(provide);
          };
          for (const [blockGas, calls, call] of [
            [60_000_000n, ["loops", "pays"], 0],
            [60_000_000n, ["pays", "loops", "pays"], 1],
            // a chain with small blocks: it had all the gas of one
            [10_000_000n, ["loops", "pays"], 0],
          ] as const) {
            const error = yield* fails(blockGas, ...calls);
            assert.instanceOf(error, Tx.Reverted);
            assert.strictEqual(error.call, call);
            assert.strictEqual(error.cause?.message, "out of gas");
          }
          // sent as a transaction, it has more than what the one before it left
          const error = yield* fails(10_000_000n, "pays", "loops", "pays");
          assert.include(["RpcError", "SignerError"], error._tag);
          assert.include(error.message, refusal);
        }),
    );
  }
});

describe("nobody burnt the gas", () => {
  it.effect(
    "Tx.estimate does not say that the last one failed, when the others left it too little",
    () =>
      Effect.gen(function* () {
        const estimated = Tx.estimate(callsOf("fills", "fills"), { from: alice });
        const error = yield* Effect.flip(estimated).pipe(node().provide);
        assert.strictEqual(error._tag, "RpcError");
        assert.strictEqual(error.message, "out of gas");
      }),
  );

  for (const [name, { run, rounds }] of Object.entries(ways)) {
    it.effect(`${name} gives the words of the node when the calls need more than a block`, () =>
      Effect.gen(function* () {
        for (const calls of [
          callsOf("fills", "pays", "fills", "pays"),
          // what is left is just what the third needs
          callsOf("fills", "fills", "pays"),
        ]) {
          const error = yield* Effect.flip(run(calls)).pipe(node().provide);
          assert.include(["RpcError", "SignerError"], error._tag);
          assert.include(error.message, refusal);
        }
      }),
    );

    it.effect(`${name} asks once when each call succeeds`, () =>
      Effect.gen(function* () {
        const answering = node();
        yield* run(callsOf("pays", "fills", "pays")).pipe(answering.provide);
        assert.strictEqual(answering.times("eth_simulateV1"), 1);
      }),
    );

    it.effect(`${name} gives the first refusal when the node goes away meanwhile`, () =>
      Effect.gen(function* () {
        const answering = node({
          eth_simulateV1: ([{ blockStateCalls }]) =>
            blockStateCalls[0].calls.length === 4
              ? simulated(blockStateCalls[0].calls)
              : fails(-32005, "too many requests"),
        });
        const error = yield* Effect.flip(run(callsOf("burns", "pays", "pays", "pays"))).pipe(
          answering.provide,
        );
        assert.include(error.message, refusal);
        // the whole list, then half of it
        assert.strictEqual(answering.times("eth_simulateV1"), rounds * 2);
      }),
    );
  }
});

describe("one call burns all the gas", () => {
  // what each client says of it
  for (const [client, code, words] of [
    ["Geth, Nethermind, Erigon", -32000, "invalid opcode: INVALID"],
    ["reth", -32003, "EVM error: InvalidFEOpcode"],
    ["anvil", -32003, "EVM error InvalidFEOpcode"],
    ["Geth, for a stack", -32000, "stack overflow"],
    ["Geth, for a memory that nobody can pay", -32000, "gas uint64 overflow"],
    ["Geth, for code that no contract can have", -32000, "invalid code: must not begin with 0xef"],
    [
      "Besu",
      -32000,
      "Transaction processing could not be completed due to an exception (Bad jump destination)",
    ],
  ] as const) {
    it.effect(`${client}: it is the call that failed`, () =>
      Effect.gen(function* () {
        const { provide } = node({
          eth_call: () => fails(code, words),
          eth_estimateGas: () => fails(code, words),
        });
        const call = { to: made(3), data: Erc20.transfer(bob, 5n) };
        for (const run of [
          Effect.asVoid(Tx.simulate(call, { from: alice })),
          Effect.asVoid(Tx.estimate(call, { from: alice })),
        ]) {
          const error = yield* Effect.flip(run).pipe(provide);
          assert.instanceOf(error, Tx.Reverted);
          assert.strictEqual(
            error.message,
            `transfer(${bob}, 5) at ${made(3)} reverted without data (the node said: ${words})`,
          );
        }
      }),
    );
  }

  it.effect("an account that cannot pay is no call that failed", () =>
    Effect.gen(function* () {
      const words = "EVM error OutOfFunds";
      const { provide } = node({
        eth_call: () => fails(-32003, words),
        eth_estimateGas: () => fails(-32003, words),
      });
      const call = { to: bob, value: 1n };
      const simulated = yield* Effect.flip(Tx.simulate(call, { from: alice })).pipe(provide);
      assert.strictEqual(simulated._tag, "RpcError");
      const estimated = yield* Effect.flip(Tx.estimate(call, { from: alice })).pipe(provide);
      assert(estimated._tag === "SignerError");
      assert.strictEqual(estimated.reason._tag, "InsufficientFunds");
    }),
  );

  it.effect("one that runs out of gas while it is measured is not said to fail", () =>
    Effect.gen(function* () {
      // reth measures with the gas that the account can pay
      const words = "out of gas: gas required exceeds: 21500";
      const { provide } = node({ eth_estimateGas: () => fails(-32003, words) });
      const error = yield* Effect.flip(Tx.estimate({ to: bob }, { from: alice })).pipe(provide);
      assert.strictEqual(error._tag, "RpcError");
      assert.strictEqual(error.message, words);
    }),
  );
});

describe("Tx.preview, whose reads are around the calls", () => {
  const reads = `0x${[1n, 1n].map((value) => `01${"00".repeat(8)}00000020${word(value)}`).join("")}`;

  /** The reader answers, or burns the gas itself. */
  const reading = (burns: boolean) =>
    node({
      eth_simulateV1: ([{ blockStateCalls }]) => {
        const { calls } = blockStateCalls[0] as { calls: ReadonlyArray<{ to: string }> };
        const { to: reader } = calls[0]!;
        const run = calls.map(({ to }) => ({ to: to === reader && burns ? does.burns.to : to }));
        return Effect.map(simulated(run), ([block]) => [
          {
            ...block!,
            calls: block!.calls.map((call, index) =>
              calls[index]!.to === reader && !burns ? { ...call, returnData: reads } : call,
            ),
          },
        ]);
      },
    });

  it.effect("names the call that burnt the gas", () =>
    Effect.gen(function* () {
      for (const calls of [callsOf("burns"), callsOf("pays", "burns", "pays")]) {
        const error = yield* Effect.flip(Tx.preview(calls, { from: alice })).pipe(
          reading(false).provide,
        );
        assert.instanceOf(error, Tx.Reverted);
        assert.strictEqual(error.call, calls.length === 1 ? 0 : 1);
        assert.strictEqual(error.cause?.message, "invalid opcode: INVALID");
      }
    }),
  );

  it.effect("says so when it was a read", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(Tx.preview(callsOf("pays"), { from: alice })).pipe(
        reading(true).provide,
      );
      assert.instanceOf(error, Tx.Unsupported);
      assert.include(error.message, "takes more gas than the node gives (invalid opcode: INVALID)");
    }),
  );
});
