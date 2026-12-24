import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Err, type Hash, RpcError, Transport, Tx } from "../../src/index.ts";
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

/** What `Tx.receipt` says of a reverted transaction that used `used`, on a node that runs it again as told. */
const failure = (
  used: number,
  again: Effect.Effect<unknown, RpcError.RpcError>,
  sent: object | null = transaction,
) =>
  Tx.receipt(hash, { errors: Err.of([{ to: token, data: Token.transfer(alice, 1n) }]) }).pipe(
    Effect.flip,
    Effect.map((error) => error as Extract<typeof error, { _tag: "TxReverted" }>),
    Effect.provideService(
      Transport.Transport,
      Transport.Transport.of({
        request: (method) => {
          if (method === "eth_getTransactionReceipt") {
            return Effect.succeed({ ...receipt, gasUsed: hex(used) });
          }
          return method === "eth_getTransactionByHash" ? Effect.succeed(sent) : again;
        },
      }),
    ),
  );

const RAN_OUT = "A call reverted: it ran out of gas, its transaction used its whole limit";

describe("a transaction that used its whole limit", () => {
  it.effect("ran out of gas, whatever the node says when it is run again", () =>
    Effect.gen(function* () {
      for (const again of [
        Effect.succeed("0x"),
        refuses(-32000, "out of gas"),
        refuses(-32000, "missing trie node"),
        refuses(3, "execution reverted", "0x"),
      ]) {
        const error = yield* failure(LIMIT, again);
        assert.strictEqual(error.outOfGas, true);
        assert.strictEqual(error.message, RAN_OUT);
      }
      // run again a block earlier, it may revert for a reason of that block
      const other = yield* failure(LIMIT, refuses(3, "execution reverted", broke));
      assert.strictEqual(other.outOfGas, true);
      assert.strictEqual(other.reason._tag, "ERC20InsufficientBalance");
      assert.include(other.message, `${RAN_OUT} (run again: ERC20InsufficientBalance`);
    }),
  );

  it.effect("is told from one that reverted with gas left", () =>
    Effect.gen(function* () {
      const error = yield* failure(LIMIT - 1, refuses(3, "execution reverted", "0x"));
      assert.isFalse("outOfGas" in error);
      assert.strictEqual(error.message, "A call reverted: Reverted without data");
      // a node that no longer has the transaction: its limit is not known
      const unknown = yield* failure(LIMIT, Effect.succeed("0x"), null);
      assert.isUndefined(unknown.outOfGas);
    }),
  );

  it.effect("says nothing on Monad, whose receipts give the limit for every transaction", () =>
    Effect.gen(function* () {
      for (const chainId of [143, 10143]) {
        const sent = { ...transaction, chainId: hex(chainId) };
        const error = yield* failure(LIMIT, refuses(3, "execution reverted", broke), sent);
        assert.isUndefined(error.outOfGas);
        assert.match(error.message, /^A call reverted: ERC20InsufficientBalance/);
      }
      const elsewhere = yield* failure(LIMIT, Effect.succeed("0x"), {
        ...transaction,
        chainId: "0x1",
      });
      assert.strictEqual(elsewhere.outOfGas, true);
    }),
  );
});
