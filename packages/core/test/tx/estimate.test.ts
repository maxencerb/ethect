import { assert, describe, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import {
  Address,
  Chain,
  RpcError,
  Signer,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { mainnet } from "../../src/chains.ts";
import { register } from "../../src/internal/chain.ts";
import { accounts } from "../crypto/keys.ts";
import { holding } from "./simulate/kit.ts";

const poor = `0x${"9d".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const pay = { to: bob, value: 1n };

type Answer = (params: ReadonlyArray<any>) => Effect.Effect<unknown, Transport.Error>;

const refuses = (code: number, message: string, data?: unknown) =>
  Effect.fail(RpcError.fromWire({ code, message, ...(data !== undefined && { data }) }));

/** A block as a node answers it, with the base fee a test needs and nothing else read. */
const block = {
  number: "0x1",
  hash: `0x${"11".repeat(32)}`,
  parentHash: `0x${"22".repeat(32)}`,
  sha3Uncles: `0x${"33".repeat(32)}`,
  miner: bob,
  stateRoot: `0x${"44".repeat(32)}`,
  transactionsRoot: `0x${"55".repeat(32)}`,
  receiptsRoot: `0x${"66".repeat(32)}`,
  logsBloom: `0x${"00".repeat(256)}`,
  gasLimit: "0x1c9c380",
  gasUsed: "0x0",
  timestamp: "0x1",
  extraData: "0x",
  mixHash: `0x${"77".repeat(32)}`,
  nonce: "0x0000000000000000",
  size: "0x1",
  transactions: [],
  uncles: [],
};

/** A node that answers as a test says. Its base fee is 100 wei, and its tip 10. */
const node = (answers: Readonly<Record<string, Answer>>) => {
  const asked: Array<string> = [];
  const all: Readonly<Record<string, Answer>> = {
    eth_getBlockByNumber: () => Effect.succeed({ ...block, baseFeePerGas: "0x64" }),
    eth_maxPriorityFeePerGas: () => Effect.succeed("0xa"),
    eth_gasPrice: () => Effect.succeed("0x7"),
    ...answers,
  };
  return {
    asked,
    provide: Effect.provideService(
      Transport.Transport,
      Transport.Transport.of({
        request: (method, params) => {
          asked.push(method);
          return (
            all[method]?.(params as ReadonlyArray<any>) ?? refuses(-32601, `no method ${method}`)
          );
        },
      }),
    ),
  };
};

/**
 * Whether the sender is given a balance, wherever the method takes it. It has to pay any gas at
 * any fee: Geth counts 2^64 gas when its operator sets no limit. And a contract that reads it
 * has to be able to multiply it by 1e18 twice.
 */
const isFunded = (overrides: Record<string, { balance?: string }> | undefined) =>
  Object.values(overrides ?? {}).some(({ balance }) => {
    if (balance === undefined) return false;
    assert.isTrue(BigInt(balance) >= (2n ** 64n - 1n) ** 2n, balance);
    assert.isTrue(BigInt(balance) * 10n ** 36n < 2n ** 256n, balance);
    return true;
  });

describe("Tx.estimate refuses what a send refuses, and asks no node", () => {
  const authorizationList = [
    { chainId: 1n, address: bob, nonce: 0n, yParity: 0, r: "0x1", s: "0x1" },
  ] as const;

  for (const [name, fields] of [
    ["nonce", { nonce: 3 }],
    ["authorizationList", { authorizationList }],
  ] as const) {
    it.effect(`${name}, given once for two calls`, () =>
      Effect.gen(function* () {
        const { asked, provide } = node({});
        const error = yield* Effect.flip(provide(Tx.estimate([pay, pay], { from: poor, fields })));
        assert(error._tag === "TxUnsupported");
        assert.strictEqual(error.reason._tag, "Signing");
        assert.include(error.message, `${name} is of one transaction, and these calls take 2`);
        assert.deepStrictEqual(asked, []);
      }),
    );
  }
});

describe("Tx.estimate on nodes that refuse an account in their own way", () => {
  // each is what a client answered `eth_estimateGas` with: test/fixtures/refusals/
  for (const [client, refusal] of [
    ["reth", refuses(-32003, "EVM error: OutOfFunds")],
    ["Besu", refuses(-32004, "Insufficient funds for transfer")],
    ["zkSync", refuses(3, "insufficient funds for gas + value. balance: 0", "0x")],
    ["one whose words nobody knows", refuses(-32000, "computer says no")],
    ["one that reverts without a word", refuses(3, "execution reverted", "0x")],
  ] as const) {
    it.effect(`${client}: the cost is told, and its words are not needed`, () =>
      Effect.gen(function* () {
        const answering = node({
          eth_estimateGas: ([, , overrides]) =>
            isFunded(overrides) ? Effect.succeed("0x5208") : refusal,
        });
        const cost = yield* answering.provide(Tx.estimate(pay, { from: poor }));
        assert.deepStrictEqual(cost, {
          fee: 21_000n * 110n,
          maxFee: 21_000n * 210n,
          fields: [{ gas: 21_000n, maxFeePerGas: 210n, maxPriorityFeePerGas: 10n }],
        });
      }),
    );
  }

  it.effect("an account that runs code: any revert is measured once more with a balance", () =>
    Effect.gen(function* () {
      const Key = Signer.privateKey(Redacted.make(accounts[0]!.hex));
      const delegated = Tx.delegate(bob);
      const estimate = (to: Address.Address) => Tx.estimate({ to, value: 1n }, { from: poor });
      for (const program of [estimate(bob).pipe(delegated, Effect.provide(Key)), estimate(poor)]) {
        // whether each measure was given a balance
        const funded = new Set<boolean>();
        const answering = node({
          eth_estimateGas: ([{ authorizationList }, , overrides]) => {
            funded.add(isFunded(overrides));
            return isFunded(overrides)
              ? Effect.succeed(authorizationList === undefined ? "0x5208" : "0xb3b0")
              : refuses(3, "execution reverted", "0x5a154675");
          },
        });
        const { fee } = yield* answering.provide(program);
        assert.isTrue(fee > 0n);
        assert.deepStrictEqual([...funded], [false, true]);
      }
      // an account without code: the revert is that of the call, and is not asked twice
      const plain = node({ eth_estimateGas: () => refuses(3, "execution reverted", "0x5a154675") });
      const error = yield* Effect.flip(plain.provide(estimate(bob)));
      assert.strictEqual(error._tag, "TxReverted");
      assert.lengthOf(
        plain.asked.filter((method) => method === "eth_estimateGas"),
        1,
      );
    }),
  );

  it.effect("a node that takes no override: the failure says the account cannot pay", () =>
    Effect.gen(function* () {
      const words = "insufficient funds for gas * price + value: address 0x9d have 0";
      // the second has the code of a revert, and is none
      for (const refusal of [refuses(-32000, words), refuses(3, words, "0x")]) {
        const scroll = node({
          eth_estimateGas: (params) =>
            params.length > 2 ? refuses(-32602, "too many arguments, want at most 2") : refusal,
        });
        const error = yield* Effect.flip(scroll.provide(Tx.estimate(pay, { from: poor })));
        assert(error._tag === "SignerError", error._tag);
        assert.strictEqual(error.reason._tag, "InsufficientFunds");
        assert.include(error.message, "have 0");
      }
    }),
  );

  it.effect("a node that refuses for a reason nobody knows, twice: its first answer", () =>
    Effect.gen(function* () {
      let times = 0;
      const answering = node({
        eth_estimateGas: () => Effect.suspend(() => refuses(-32000, `no, ${++times}`)),
      });
      const error = yield* Effect.flip(answering.provide(Tx.estimate(pay, { from: poor })));
      assert.strictEqual(error._tag, "RpcError");
      assert.strictEqual(error.message, "no, 1");
    }),
  );

  it.effect("the balance is asked first, and a node that is down is not asked twice", () =>
    Effect.gen(function* () {
      const down = node({
        eth_estimateGas: () =>
          Effect.fail(
            new TransportError.TransportError({
              reason: { _tag: "Unreachable" },
              message: "The node could not be reached",
            }),
          ),
      });
      const error = yield* Effect.flip(down.provide(Tx.estimate(pay, { from: poor })));
      assert.strictEqual(error._tag, "TransportError");
      assert.strictEqual(down.asked.filter((method) => method === "eth_estimateGas").length, 1);
    }),
  );

  it.effect("several calls: the refusal of the request, or of a call in its answer", () =>
    Effect.gen(function* () {
      const answer = (call: object) => Effect.succeed([{ ...block, calls: [call, call] }]);
      const done = { returnData: "0x", logs: [], gasUsed: "0x5208", status: "0x1" };
      const lacking = { code: -38014, message: "insufficient funds" };
      for (const refusal of [
        refuses(lacking.code, lacking.message),
        // Base answers the request, and refuses each call
        answer({ ...done, gasUsed: "0x0", status: "0x0", error: lacking }),
      ]) {
        const answering = node({
          eth_simulateV1: ([{ blockStateCalls }]) =>
            isFunded(blockStateCalls[0].stateOverrides) ? answer(done) : refusal,
        });
        const cost = yield* answering.provide(Tx.estimate([pay, pay], { from: poor }));
        assert.strictEqual(cost.fee, 2n * 21_000n * 110n);
        // what is simulated gets its margin, a plain transfer too
        assert.strictEqual(cost.maxFee, 2n * 31_500n * 210n);
      }
    }),
  );

  it.effect("several calls on a node without eth_simulateV1: Tx.Unsupported gas, asked once", () =>
    Effect.gen(function* () {
      const old = node({});
      const error = yield* Effect.flip(old.provide(Tx.estimate([pay, pay], { from: poor })));
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Gas");
      assert.strictEqual(old.asked.filter((method) => method === "eth_simulateV1").length, 1);
    }),
  );

  it.effect("the first account of the signer, or the one said, which is given the balance", () =>
    Effect.gen(function* () {
      const seen: Array<unknown> = [];
      const answering = node({
        eth_estimateGas: ([{ from }, , overrides]) => {
          seen.push([from, Object.keys(overrides ?? {})]);
          return isFunded(overrides) ? Effect.succeed("0x5208") : refuses(-32000, "no");
        },
      });
      const signer = holding(poor, bob);
      const estimating = Tx.estimate(pay).pipe(answering.provide, signer.provide);
      yield* estimating;
      const [first, second] = [poor, bob].map(Address.checksum);
      assert.deepStrictEqual(seen.splice(0), [
        [first, []],
        [first, [first]],
      ]);
      // said around it or in it, the signer is not asked
      yield* estimating.pipe(Tx.from(bob));
      yield* Tx.estimate(pay, { from: bob }).pipe(answering.provide);
      assert.deepStrictEqual(seen, [
        [second, []],
        [second, [second]],
        [second, []],
        [second, [second]],
      ]);
      assert.strictEqual(signer.asked(), 1);
    }),
  );

  it.effect("a chain with no base fee: its gas price", () =>
    Effect.gen(function* () {
      const answering = node({
        eth_getBlockByNumber: () => Effect.succeed(block),
        eth_estimateGas: () => Effect.succeed("0x5208"),
      });
      const cost = yield* answering.provide(Tx.estimate(pay, { from: poor }));
      assert.deepStrictEqual(cost, {
        fee: 147_000n,
        maxFee: 147_000n,
        fields: [{ gas: 21_000n, gasPrice: 7n }],
      });
      // a cap that is set, where nothing says the base fee: what it would pay is that cap
      const capped = yield* answering.provide(
        Tx.estimate(pay, { from: poor, fields: { maxFeePerGas: 9n } }),
      );
      assert.deepStrictEqual([capped.fee, capped.maxFee], [189_000n, 189_000n]);
    }),
  );

  it.effect("the cost of a call: what is measured now, and the limit at most", () =>
    Effect.gen(function* () {
      const answering = node({ eth_estimateGas: () => Effect.succeed("0x186a0") });
      const cost = yield* answering.provide(Tx.estimate(pay, { from: poor }));
      assert.deepStrictEqual(cost, {
        fee: 100_000n * 110n,
        maxFee: 120_000n * 210n,
        fields: [{ gas: 120_000n, maxFeePerGas: 210n, maxPriorityFeePerGas: 10n }],
      });
      // the block is read once, for the base fee and for its limit
      assert.strictEqual(
        answering.asked.filter((method) => method === "eth_getBlockByNumber").length,
        1,
      );
    }),
  );

  it.effect("on Monad the limit is what is paid: the likely cost is counted with it", () =>
    Effect.gen(function* () {
      const answering = node({
        eth_chainId: () => Effect.succeed("0x8f"),
        eth_estimateGas: () => Effect.succeed("0x186a0"),
      });
      const estimate = Effect.gen(function* () {
        register(yield* Transport.Transport, Chain.make({ ...mainnet, id: 143, name: "Monad" }));
        return yield* Tx.estimate(pay, { from: poor });
      });
      const cost = yield* answering.provide(estimate);
      assert.deepStrictEqual([cost.fee, cost.maxFee], [120_000n * 110n, 120_000n * 210n]);

      // its eth_simulateV1 gives the limit of a call as what it used: several are not measured
      const several = Effect.gen(function* () {
        register(yield* Transport.Transport, Chain.make({ ...mainnet, id: 143, name: "Monad" }));
        return yield* Effect.flip(Tx.estimate([pay, pay], { from: poor }));
      });
      const asked = node({});
      const error = yield* asked.provide(several);
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Gas");
      assert.deepStrictEqual(asked.asked, []);
    }),
  );

  it.effect("a signer on Monad refuses several once it knows its chain, and asks no more", () =>
    Effect.gen(function* () {
      const answering = node({ eth_chainId: () => Effect.succeed("0x8f") });
      const submit = (fields: Tx.Fields) =>
        Effect.flatMap(Tx.plan([pay, pay]), ([step]) => Tx.submit(step!, { fields }));
      const error = yield* answering.provide(Effect.flip(submit({})));
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Gas");
      assert.deepStrictEqual(answering.asked, ["eth_chainId"]);

      // with the gas of each, nothing is to be measured: it goes on to what is left to ask
      const set = yield* answering.provide(Effect.flip(submit({ gas: 21_000n })));
      assert.notStrictEqual(set._tag, "TxUnsupported");
      assert.notInclude(answering.asked, "eth_simulateV1");
      assert.include(answering.asked, "eth_getBlockByNumber");
    }).pipe(Effect.provide(Signer.privateKey(Redacted.make(accounts[0]!.hex)))),
  );

  it.effect("an account that cannot pay is told a limit within a small block too", () =>
    Effect.gen(function* () {
      const answering = node({
        eth_getBlockByNumber: () =>
          Effect.succeed({ ...block, gasLimit: "0x1adb0", baseFeePerGas: "0x64" }),
        eth_estimateGas: ([, , overrides]) =>
          isFunded(overrides) ? Effect.succeed("0x186a0") : refuses(-32000, "no"),
      });
      const { fields } = yield* answering.provide(Tx.estimate(pay, { from: poor }));
      assert.strictEqual(fields[0].gas, 110_000n);
    }),
  );
});
