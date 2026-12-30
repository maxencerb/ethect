import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import {
  type Address,
  Chain,
  Err,
  type Hash,
  RpcError,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { mainnet } from "../../src/chains.ts";
import { register } from "../../src/internal/chain.ts";
import * as MockChain from "../harness/mockChain.ts";
import { Token } from "../contract/definitions.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const token = `0x${"70".repeat(20)}` as Address.Address;
const hash = `0x${"aa".repeat(32)}` as Hash.Hash;
const LIMIT = 46_146;
const hex = (value: number) => `0x${value.toString(16)}`;

const receipt = {
  transactionHash: hash,
  transactionIndex: "0x0",
  blockHash: `0x${"bb".repeat(32)}`,
  blockNumber: "0x9",
  from: alice,
  to: token,
  cumulativeGasUsed: hex(LIMIT),
  logs: [],
  logsBloom: "0x",
  status: "0x0",
};

const transaction = {
  hash,
  from: alice,
  to: token,
  nonce: "0x0",
  gas: hex(LIMIT),
  gasPrice: "0x1",
  value: "0x0",
  input: "0x",
  blockHash: receipt.blockHash,
  blockNumber: receipt.blockNumber,
  transactionIndex: "0x0",
  r: "0x1",
  s: "0x1",
};

const refuses = (code: number, message: string, data?: string) =>
  Effect.fail(RpcError.fromWire({ code, message, ...(data !== undefined && { data }) }));

/** `ERC20InsufficientBalance(alice, 0, 1)`, as a node answers it. */
const broke = `0xe450d38c${alice.slice(2).padStart(64, "0")}${"0".repeat(64)}${"1".padStart(64, "0")}`;

type Answer = Effect.Effect<unknown, Transport.Error>;

/**
 * What the node answers when the transaction is run again: with its gas, before its block and after
 * it, then with no `gas`.
 */
interface Again {
  readonly before?: Answer;
  readonly limited: Answer;
  readonly freely?: Answer;
}

const PASSES = Effect.succeed("0x");
const NO_DATA = refuses(3, "execution reverted", "0x");

/** What `Tx.receipt` says of a reverted transaction that used `used`, and the calls it was run again with. */
const failure = (
  used: number,
  { limited, before = limited, freely = Effect.die("run with no gas") }: Again,
  sent: object | null = transaction,
  chainId?: number,
) =>
  Effect.gen(function* () {
    const calls: Array<Transport.Params> = [];
    const node = Transport.Transport.of({
      request: (method, params) => {
        if (method === "eth_getTransactionReceipt") {
          return Effect.succeed({ ...receipt, gasUsed: hex(used) });
        }
        if (method === "eth_getTransactionByHash") return Effect.succeed(sent);
        if (method === "eth_getBlockByNumber") return Effect.succeed(MockChain.blockOf(receipt));
        // the time of its block is not known: it is run before it as it is
        if (method === "eth_getBlockByHash") return Effect.succeed(null);
        calls.push(params);
        const [request, block] = params as readonly [object, string];
        if (!("gas" in request)) return freely;
        return block === "0x8" ? before : limited;
      },
    });
    if (chainId !== undefined) {
      register(node, Chain.make({ ...mainnet, id: chainId }));
    }
    const error = yield* Tx.receipt(hash, {
      errors: Err.of([{ to: token, data: Token.transfer(alice, 1n) }]),
    }).pipe(
      Effect.flip,
      Effect.map((error) => error as Extract<typeof error, { _tag: "TxReverted" }>),
      Effect.provideService(Transport.Transport, node),
    );
    return { error, calls };
  });

const RAN_OUT =
  "A call reverted: it ran out of gas. Send it with more: its `gas`, or `Tx.GasMargin`";

describe("a mined transaction that failed, run again", () => {
  it.effect("fails with no data, and passes with more gas: it ran out of gas", () =>
    Effect.gen(function* () {
      for (const [limited, used] of [
        [refuses(-32000, "out of gas"), LIMIT],
        [NO_DATA, LIMIT],
        // a proxy keeps some gas when the contract behind it runs out: not all of it is used
        [NO_DATA, LIMIT - 500],
      ] as const) {
        const { error, calls } = yield* failure(used, { limited, freely: PASSES });
        assert.strictEqual(error.outOfGas, true);
        assert.strictEqual(error.message, RAN_OUT);
        assert.strictEqual(error.reason._tag, "RevertUnknown");
        const [request] = calls[0] as [object];
        const { gas: _, ...free } = request as { readonly gas: string };
        assert.propertyVal(request, "gas", hex(LIMIT));
        assert.sameDeepMembers(calls.slice(0, 2), [
          [request, "0x8"],
          [request, "0x9"],
        ]);
        // on the state after its block: what came before it there may be what made it cost more
        assert.deepStrictEqual(calls.slice(2), [[free, "0x9"]]);
      }
    }),
  );

  it.effect(
    "passes before its block, and lacks gas after it: what came first made it cost more",
    () =>
      Effect.gen(function* () {
        const limited = refuses(-32000, "out of gas");
        const again = { before: PASSES, limited, freely: PASSES };
        const { error } = yield* failure(LIMIT, again);
        assert.isTrue(error.outOfGas);
        assert.strictEqual(error.reason._tag, "RevertUnknown");
        // behind a proxy its receipt does not say it: nobody is sure
        const proxied = yield* failure(LIMIT - 500, { before: PASSES, limited: NO_DATA });
        assert.isFalse("outOfGas" in proxied.error);
        assert.strictEqual(proxied.error.reason._tag, "TxUnexplained");
        // and it is no lack of gas when it fails with more
        const fails = yield* failure(LIMIT, { ...again, freely: NO_DATA });
        assert.isFalse("outOfGas" in fails.error);
        assert.strictEqual(fails.error.reason._tag, "TxUnexplained");
      }),
  );

  it.effect("used 2^24 of a higher limit: since Glamsterdam no transaction burns more", () =>
    Effect.gen(function* () {
      const [most, sent] = [2 ** 24, { ...transaction, gas: hex(20_000_000) }];
      const limited = refuses(-32000, "out of gas");
      const ran = yield* failure(most, { limited, freely: PASSES }, sent);
      assert.isTrue(ran.error.outOfGas);
      assert.strictEqual(ran.error.reason._tag, "RevertUnknown");
      // its block had another state
      const passed = yield* failure(most, { limited: PASSES }, sent);
      assert.isTrue(passed.error.outOfGas);
      // an opcode that is none is told as what it is
      const invalid = refuses(-32000, "invalid opcode: INVALID");
      const { error } = yield* failure(most, { limited: invalid, freely: invalid }, sent);
      assert.isFalse("outOfGas" in error);
      assert.strictEqual(error.reason._tag, "RevertUnknown");
      // what used another amount is no halt
      const left = yield* failure(most + 1, { limited: PASSES }, sent);
      assert.isFalse("outOfGas" in left.error);
    }),
  );

  it.effect("reverts with data: that is the reason, and nothing is said of gas", () =>
    Effect.gen(function* () {
      const limited = refuses(3, "execution reverted", broke);
      const { error, calls } = yield* failure(LIMIT - 1, { limited });
      assert.isFalse("outOfGas" in error);
      assert.match(error.message, /^A call reverted: ERC20InsufficientBalance/);
      assert.lengthOf(calls, 2);
    }),
  );

  it.effect("fails with more gas too: a revert like any other, whatever it used", () =>
    Effect.gen(function* () {
      const invalid = refuses(-32000, "invalid opcode: INVALID");
      for (const [answer, used, message] of [
        [NO_DATA, LIMIT - 1, "A call reverted without data"],
        [invalid, LIMIT, "A call reverted without data (the node said: invalid opcode: INVALID)"],
      ] as const) {
        const { error } = yield* failure(used, { limited: answer, freely: answer });
        assert.isFalse("outOfGas" in error);
        assert.strictEqual(error.message, message);
      }
      // 4,000 bytes to a contract that reverts use the whole of an estimate, the floor of the data
      const floor = yield* failure(LIMIT, { limited: NO_DATA, freely: NO_DATA });
      assert.isFalse("outOfGas" in floor.error);
      // the reason it has with more gas is the one to say
      const freely = refuses(3, "execution reverted", broke);
      const { error } = yield* failure(LIMIT - 1, { limited: NO_DATA, freely });
      assert.isUndefined(error.outOfGas);
      assert.strictEqual(error.reason._tag, "ERC20InsufficientBalance");
    }),
  );

  it.effect("passes both times, its block having had another state: what it used says it", () =>
    Effect.gen(function* () {
      const limited = PASSES;
      const all = yield* failure(LIMIT, { limited });
      assert.isTrue(all.error.outOfGas);
      assert.strictEqual(all.error.message, RAN_OUT);
      assert.strictEqual(all.error.reason._tag, "TxUnexplained");
      const { error } = yield* failure(LIMIT - 1, { limited });
      assert.isFalse("outOfGas" in error);
      assert.strictEqual(error.reason._tag, "TxUnexplained");
    }),
  );

  it.effect("on Monad, whose receipts give the limit, only what running it says is said", () =>
    Effect.gen(function* () {
      for (const chainId of [143, 10143]) {
        // known by the transport, for a transaction that does not say it, or by the transaction
        const passed = yield* failure(LIMIT, { limited: PASSES }, transaction, chainId);
        assert.isUndefined(passed.error.outOfGas);
        const typed = { ...transaction, chainId: hex(chainId) };
        assert.isUndefined((yield* failure(LIMIT, { limited: PASSES }, typed)).error.outOfGas);
        const again = { limited: NO_DATA, freely: PASSES };
        assert.isTrue((yield* failure(LIMIT, again, transaction, chainId)).error.outOfGas);
      }
      const elsewhere = yield* failure(LIMIT, { limited: PASSES }, transaction, 1);
      assert.isTrue(elsewhere.error.outOfGas);
    }),
  );

  it.effect("cannot be run by a node that does not answer, or that has lost it", () =>
    Effect.gen(function* () {
      const silent = Effect.fail(
        new TransportError.TransportError({
          reason: { _tag: "Unreachable" },
          message: "The node is away",
        }),
      );
      const reasons = [
        yield* failure(LIMIT, { limited: silent }),
        yield* failure(LIMIT, { limited: refuses(-32000, "missing trie node") }),
        yield* failure(LIMIT, { limited: PASSES }, null),
      ];
      for (const { error } of reasons) {
        assert.isFalse("outOfGas" in error);
        assert(error.reason._tag === "TxUnexplained");
        assert.strictEqual(error.reason.replay, "unanswered");
      }
      // it is run twice, and the node is gone when it is asked for more
      const { error } = yield* failure(LIMIT - 1, { limited: NO_DATA, freely: silent });
      assert.isFalse("outOfGas" in error);
      assert.strictEqual(error.message, "A call reverted without data");
    }),
  );
});
