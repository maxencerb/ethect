/**
 * The batches a wallet runs through the code it gave an account. Rainbow's is a deployment of
 * Uniswap's Calibur, which is not under a licence its code can be kept here with: what stands in
 * its place reverts as it does, whatever it is called with.
 */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { encodeErrorResult, encodeFunctionData, parseAbi } from "viem";
import { Abi, Address, Call, Delegation, Err, type Hex, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { ExceededMaxDeposit } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import { ANVIL, CAP, quickly, scripted } from "../tx/kit.ts";
import { chain, deposit } from "./kit.ts";

const calibur = parseAbi([
  "struct Call { address to; uint256 value; bytes data; }",
  "struct BatchedCall { Call[] calls; bool revertOnFailure; }",
  "function execute(BatchedCall batchedCall) payable",
  "error CallFailed(bytes reason)",
]);

/** The code of a contract that reverts with `data`, however it is called. */
const reverting = (data: Hex.Hex): Hex.Hex => {
  const size = ((data.length - 2) / 2).toString(16).padStart(4, "0");
  return `0x61${size}80600a5f395ffd${data.slice(2)}`;
};

const account = Address.makeUnsafe(`0x${"ca11b0".padEnd(40, "0")}`);

/** An approval, and a deposit over what the vault takes: what the wallet was asked to run. */
const upgraded = Effect.gen(function* () {
  const kit = yield* chain;
  const calls = deposit(kit, CAP + 1n);
  const vault = yield* Call.encode(calls[1]);
  const said = yield* Effect.flip(Eth.call({ from: kit.alice, to: kit.vault, data: vault.data }));
  assert(said._tag === "RpcError" && said.reason._tag === "ExecutionReverted");
  const inner = said.reason.data!;
  yield* Anvil.setCode(
    account,
    reverting(encodeErrorResult({ abi: calibur, errorName: "CallFailed", args: [inner] })),
  );
  yield* Anvil.setCode(kit.alice, Delegation.toCode(account));
  const encoded = yield* Effect.forEach(calls, Call.encode);
  const batch = encodeFunctionData({
    abi: calibur,
    functionName: "execute",
    args: [{ calls: encoded.map((call) => ({ ...call, to: call.to! })), revertOnFailure: true }],
  });
  return { ...kit, calls, encoded, batch };
});

/** A transaction that is mined and reverts. */
const mined = (from: Address.Address, to: Address.Address, data: Hex.Hex) =>
  Effect.map(
    Eth.sendTransactionSync({ from, to, data, gas: 500_000n }),
    ({ status, transactionHash }) => {
      assert.strictEqual(status, "reverted");
      return transactionHash;
    },
  );

/** Waits for the batch of a wallet that says no more than EIP-5792 does: it reverted, in these. */
const waitFor = <const Errors extends ReadonlyArray<new (value: any) => unknown>>(
  hash: Hex.Hex,
  from: Address.Address,
  errors: Errors,
) =>
  Tx.wait({ _tag: "Handle", kind: "eip5792", id: "0xb47c", from, chainId: ANVIL }, { errors }).pipe(
    Effect.flip,
    scripted({
      status: () => Effect.succeed({ _tag: "Reverted", hashes: [hash as never] }),
    }).provide,
    quickly,
  );

const CallFailed = Err.make("CallFailed", { reason: Abi.bytes });

anvil("a batch a wallet ran through the account's code", (it) => {
  it.effect("that reverted has the error of the call, out of the one of the account", () =>
    Effect.gen(function* () {
      const { alice, calls, encoded, batch } = yield* upgraded;
      // as Rainbow calls the account, and as ERC-7821 says to
      for (const data of [batch, yield* Delegation.calibur.encode(encoded)]) {
        const error = yield* waitFor(yield* mined(alice, alice, data), alice, Err.of(calls));
        assert.instanceOf(error, Tx.Reverted);
        assert.instanceOf(error.reason, ExceededMaxDeposit);
        assert.strictEqual(error.reason.max, CAP);
        // the account does not say which call it was
        assert.isFalse("call" in error);
      }
    }),
  );

  it.effect("is not looked for in a call to a contract with an error of the same name", () =>
    Effect.gen(function* () {
      const { alice, batch } = yield* upgraded;
      // a batch of one call, which the wallet sent as a transaction like any other
      const error = yield* waitFor(yield* mined(alice, account, batch), alice, [CallFailed]);
      assert.instanceOf(error, Tx.Reverted);
      assert.instanceOf(error.reason, CallFailed);
    }),
  );

  it.effect("nor in one call the program sent to the account itself", () =>
    Effect.gen(function* () {
      const { alice, batch } = yield* upgraded;
      const hash = yield* mined(alice, alice, batch);
      const pending = {
        _tag: "Transactions",
        hashes: [hash],
        from: alice,
        chainId: ANVIL,
      } as const;
      const error = yield* Effect.flip(Tx.wait(pending, { errors: [CallFailed] }));
      assert.instanceOf(error, Tx.Reverted);
      assert.instanceOf(error.reason, CallFailed);
    }).pipe(quickly),
  );

  it.effect("simulated, has the error of the call: each runs as a transaction of its own", () =>
    Effect.gen(function* () {
      const { alice, calls } = yield* upgraded;
      const error = yield* Effect.flip(Tx.simulate(calls, { from: alice }));
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
    }),
  );
});
