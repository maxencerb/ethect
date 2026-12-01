import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { Abi, type Address, Call, Err, Ev, Fn, Tx, type _ } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, quickly, setup } from "../tx/kit.ts";

// The programs of `guides/simulation`, run as the page has them. Only the node and the
// contracts differ: the token and the vault are the fixture ones, on the anvil of the test.
// The vault gives one share per asset, and takes `CAP` at most.

class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

const approve = Fn.nonpayable<[spender: _, amount: _]>()("approve", {
  inputs: [Abi.address, Abi.uint256],
  output: Abi.bool,
});

const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  output: Abi.uint256, // the shares
  errors: [ExceededMaxDeposit],
});

/** The two calls of a deposit: the approval, then the deposit that needs it. */
const depositCalls = (
  usdc: Address.Address,
  vault: Address.Address,
  user: Address.Address,
  amount: bigint,
) => [approve.at(usdc)(vault, amount), deposit.at(vault)(amount, user)] as const;

/** The shares a deposit would give, approval included. Nothing is signed, nothing is sent. */
const preview = (
  usdc: Address.Address,
  vault: Address.Address,
  user: Address.Address,
  amount: bigint,
) =>
  Effect.gen(function* () {
    // The deposit sees the approval, which no block holds.
    const calls = depositCalls(usdc, vault, user, amount);
    const { results } = yield* Tx.simulate(calls, { from: user });
    const [approved, shares] = results; // a boolean and a bigint: what each function returns
    return { approved, shares };
  });

/** What to show before the user signs: the shares, or why the deposit would fail. */
const quote = (
  usdc: Address.Address,
  vault: Address.Address,
  user: Address.Address,
  amount: bigint,
) =>
  preview(usdc, vault, user, amount).pipe(
    Effect.map(({ shares }) => `You get ${shares} shares`),
    Effect.catchTag("TxReverted", (error) =>
      Effect.succeed(
        error.reason._tag === "ERC4626ExceededMaxDeposit"
          ? `The vault takes ${error.reason.max} more` // the vault's own error, typed
          : `Call ${error.call} would revert: ${error.reason.message}`,
      ),
    ),
  );

/** A gas limit for each call as its own transaction. */
const limits = (
  usdc: Address.Address,
  vault: Address.Address,
  user: Address.Address,
  amount: bigint,
) =>
  Tx.simulate(depositCalls(usdc, vault, user, amount), {
    from: user,
    method: "simulateV1",
  }).pipe(Effect.map(({ gas }) => gas));

/** The calls that were simulated, sent: each with the limit the simulation measured. */
const send = (
  usdc: Address.Address,
  vault: Address.Address,
  user: Address.Address,
  amount: bigint,
) =>
  Effect.gen(function* () {
    const gas = yield* limits(usdc, vault, user, amount);
    return yield* Tx.send(depositCalls(usdc, vault, user, amount), {
      transaction: (gas ?? []).map((limit) => ({ gas: limit })), // one set of fields per call
    });
  });

class Deposit extends Ev.make("Deposit", {
  sender: Abi.indexed(Abi.address),
  owner: Abi.indexed(Abi.address),
  assets: Abi.uint256,
  shares: Abi.uint256,
}) {}

anvil("guides/simulation", (it) => {
  it.effect("the shares a deposit would give, before any signature: nothing is written", () =>
    Effect.gen(function* () {
      const { alice, token, vaultAt } = yield* setup;
      const usdc = token.name().to!;
      const requests = Counting.make();
      const previewed = yield* preview(usdc, vaultAt, alice, 40n).pipe(requests.provide);
      assert.deepStrictEqual(previewed, { approved: true, shares: 40n });
      // one request, and no signer in context
      assert.deepStrictEqual(
        requests.requests.map((request) => request.method),
        ["eth_call"],
      );
      // the chain is as it was: the approval was never there
      assert.strictEqual(yield* token.allowance(alice, vaultAt), 0n);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 3);
    }),
  );

  it.effect("what to show: the shares, the vault's own error, or a plain revert", () =>
    Effect.gen(function* () {
      const { alice, bob, token, vaultAt } = yield* setup;
      const usdc = token.name().to!;
      assert.strictEqual(yield* quote(usdc, vaultAt, alice, 40n), "You get 40 shares");
      assert.strictEqual(
        yield* quote(usdc, vaultAt, alice, CAP + 1n),
        `The vault takes ${CAP} more`,
      );
      // bob holds no token: the token's error is none the calls declare
      const text = yield* quote(usdc, vaultAt, bob, 40n);
      assert.match(text, /^Call 1 would revert: /);
    }),
  );

  it.effect(
    "the two methods: the same results, and a gas limit per call with simulateV1 only",
    () =>
      Effect.gen(function* () {
        const { alice, token, vaultAt } = yield* setup;
        const usdc = token.name().to!;
        const requests = Counting.make();
        const both = depositCalls(usdc, vaultAt, alice, 40n);
        const override = yield* Tx.simulate(both, { from: alice, method: "override" });
        const simulateV1 = yield* Tx.simulate(both, { from: alice, method: "simulateV1" }).pipe(
          requests.provide,
        );
        assert.deepStrictEqual(override.results, [true, 40n]);
        assert.deepStrictEqual(simulateV1.results, [true, 40n]);
        assert.isUndefined(override.gas);
        assert.strictEqual(simulateV1.gas?.length, 2);
        assert.deepStrictEqual(
          requests.requests.map((request) => request.method),
          ["eth_simulateV1"],
        );
        assert.deepStrictEqual(yield* limits(usdc, vaultAt, alice, 40n), simulateV1.gas);
      }),
  );

  it.effect("a failure with no data: more ether than the sender has", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* setup;
      const balance = yield* Eth.getBalance(alice, "latest");
      const tooMuch = [Call.make({ to: bob, value: 1n }), Call.make({ to: bob, value: balance })];
      const override = yield* Effect.flip(
        Tx.simulate(tooMuch, { from: alice, method: "override" }),
      );
      assert.strictEqual(override._tag, "TxReverted");
      const reverted = override as Tx.Reverted<never>;
      assert.strictEqual(reverted.call, 1);
      assert.deepStrictEqual(
        [reverted.reason._tag, (reverted.reason as { readonly data?: string }).data],
        ["UnknownRevert", "0x"],
      );
      // the same calls as transactions of a block: the node refuses the request
      const simulateV1 = yield* Effect.flip(
        Tx.simulate(tooMuch, { from: alice, method: "simulateV1" }),
      );
      assert.strictEqual(simulateV1._tag, "RpcError");
    }),
  );

  it.effect("then send: the deposit gives the shares the simulation said, with its gas", () =>
    Effect.gen(function* () {
      const { alice, token, vaultAt } = yield* setup;
      const usdc = token.name().to!;
      const { shares } = yield* preview(usdc, vaultAt, alice, 40n);
      const gas = yield* limits(usdc, vaultAt, alice, 40n);
      const receipts = yield* send(usdc, vaultAt, alice, 40n);
      const [deposited] = Ev.decode(Deposit, receipts[1]!.logs);
      assert.strictEqual(deposited?.shares, shares);
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual(
        sent.map((transaction) => transaction!.gas),
        gas,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );
});
