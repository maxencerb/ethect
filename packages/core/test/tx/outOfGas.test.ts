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

/** What the node answers when the transaction is run again: with its gas, then with no `gas`. */
interface Again {
  readonly limited: Answer;
  readonly freely?: Answer;
}

const PASSES = Effect.succeed("0x");
const NO_DATA = refuses(3, "execution reverted", "0x");

/** What `Tx.receipt` says of a reverted transaction that used `used`, and the calls it was run again with. */
const failure = (
  used: number,
  { limited, freely = Effect.die("run a second time") }: Again,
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
        calls.push(params);
        return "gas" in (params as ReadonlyArray<object>)[0]! ? limited : freely;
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
      for (const limited of [refuses(-32000, "out of gas"), NO_DATA]) {
        // a proxy keeps some gas when the contract behind it runs out: not all of it is used
        for (const used of [LIMIT, LIMIT - 500]) {
          const { error, calls } = yield* failure(used, { limited, freely: PASSES });
          assert.strictEqual(error.outOfGas, true);
          assert.strictEqual(error.message, RAN_OUT);
          assert.strictEqual(error.reason._tag, "RevertUnknown");
          // both on the state of the block before its own
          const [request] = calls[0] as [object];
          const { gas: _, ...free } = request as { readonly gas: string };
          assert.propertyVal(request, "gas", hex(LIMIT));
          assert.deepStrictEqual(calls, [
            [request, "0x8"],
            [free, "0x8"],
          ]);
        }
      }
    }),
  );

  it.effect("reverts with data: that is the reason, and nothing is said of gas", () =>
    Effect.gen(function* () {
      const limited = refuses(3, "execution reverted", broke);
      const { error, calls } = yield* failure(LIMIT, { limited });
      assert.isFalse("outOfGas" in error);
      assert.match(error.message, /^A call reverted: ERC20InsufficientBalance/);
      assert.lengthOf(calls, 1);
    }),
  );

  it.effect("fails with more gas too: a revert like any other, whatever it used", () =>
    Effect.gen(function* () {
      // 4,000 bytes to a contract that reverts use the whole of an estimate, the floor of the data
      for (const [limited, freely] of [
        [NO_DATA, NO_DATA],
        [refuses(-32000, "invalid opcode: INVALID"), refuses(-32000, "invalid opcode: INVALID")],
        // a node that no longer has the state cannot tell
        [refuses(-32000, "missing trie node"), refuses(-32000, "missing trie node")],
      ] as const) {
        const { error } = yield* failure(LIMIT, { limited, freely });
        assert.isFalse("outOfGas" in error);
        assert.strictEqual(error.message, "A call reverted: Reverted without data");
      }
      // the reason it has with more gas is the one to say
      const freely = refuses(3, "execution reverted", broke);
      const { error } = yield* failure(LIMIT, { limited: NO_DATA, freely });
      assert.isUndefined(error.outOfGas);
      assert.strictEqual(error.reason._tag, "ERC20InsufficientBalance");
    }),
  );

  it.effect("passes, the block before having another state: what it used says it", () =>
    Effect.gen(function* () {
      const limited = PASSES;
      assert.isTrue((yield* failure(LIMIT, { limited })).error.outOfGas);
      const { error } = yield* failure(LIMIT - 1, { limited });
      assert.isFalse("outOfGas" in error);
      assert.strictEqual(error.message, "A call reverted: Reverted without data");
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
        yield* failure(LIMIT, { limited: NO_DATA, freely: silent }),
        yield* failure(LIMIT, { limited: PASSES }, null),
      ];
      for (const { error } of reasons) {
        assert.isFalse("outOfGas" in error);
        assert.strictEqual(error.reason._tag, "RevertUnknown");
      }
    }),
  );
});
