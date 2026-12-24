import { assert } from "@effect/vitest";
import { BigDecimal, Effect } from "effect";
import { Abi, type Address, type Call, Contract, Erc20, Erc4626, Ev, Tx } from "../../src/index.ts";
import { mainnet } from "../../src/chains.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, quickly, setup } from "../tx/kit.ts";

// The programs of `guides/simulation`, run as the page has them. Only the node and the
// contracts differ: the token and the vault are the fixture ones, on the anvil of the test.
// The vault gives one share per asset, and takes `CAP` at most.

// `vault.ts`. ERC-4626 declares no error. This adds the one the vault reverts with.
const Vault = Contract.extend(
  Erc4626,
  Abi.parse(["error ERC4626ExceededMaxDeposit(address receiver, uint256 assets, uint256 max)"]),
);

/** The two calls of a deposit: the approval, then the deposit that needs it. */
const depositCalls = (
  usdc: Address.Address,
  vault: Address.Address,
  user: Address.Address,
  amount: bigint,
) => [Erc20(usdc).approve(vault, amount), Vault(vault).deposit(amount, user)] as const;

/** The shares a deposit would give, approval included. Nothing is signed, nothing is sent. */
const preview = (
  usdc: Address.Address,
  vault: Address.Address,
  user: Address.Address,
  amount: bigint,
) =>
  Effect.gen(function* () {
    // The deposit sees the approval, which no block holds.
    const { results } = yield* Tx.simulate(depositCalls(usdc, vault, user, amount), { from: user });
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
      fields: gas.map((limit) => ({ gas: limit })), // one set of fields per call
    });
  });

// --- `changes.ts`

// 1234567000000n of a token with 6 decimals: "1,234,567". Six digits after the point are enough.
const written = new Intl.NumberFormat("en", { maximumFractionDigits: 6 });
const amountOf = (value: bigint, decimals: number, mode: "floor" | "ceil") => {
  const amount = BigDecimal.round(BigDecimal.make(value, decimals), { scale: 6, mode });
  return written.format(BigDecimal.format(amount) as `${number}`);
};

// What is received is rounded down, and what is given, or may be taken, is rounded up.
const signed = (diff: bigint, decimals: number) =>
  `${diff > 0n ? "+" : ""}${amountOf(diff, decimals, "floor")}`;
const allowed = ({ amount, decimals = 0 }: Tx.Approval.DescribedToken) =>
  amount > 2n ** 255n ? "any amount of" : `up to ${amountOf(amount, decimals, "ceil")}`;

// Anyone can deploy a token whose symbol is "USDC": its address is always there.
const named = ({ symbol, token }: { symbol: string | undefined; token: Address.Address }) =>
  `${symbol ?? "unknown token"} (${token})`;

// The coin of the chain: "ETH", "POL".
const coin = mainnet.nativeCurrency.symbol;

/**
 * A line for all that changes: "-100 USDC (0xa0b8…)", "+86.947 steakUSDC (0xbeef…)",
 * "0x1111… may take up to 50 USDC (0xa0b8…)".
 */
const lines = (calls: ReadonlyArray<Call.Call<unknown, unknown>>, user: Address.Address) =>
  Effect.gen(function* () {
    // `metadata`: the symbol and the decimals of each token too, in the same request.
    const { changes, approvals, unread } = yield* Tx.preview(calls, {
      from: user,
      metadata: true,
    });
    return [
      ...changes.map((change) => {
        switch (change._tag) {
          case "Ether":
            return `${signed(change.diff, 18)} ${coin}`;
          case "Token":
            return `${signed(change.diff, change.decimals ?? 0)} ${named(change)}`;
          case "Nft":
            return `${signed(change.diff, 0)} ${named(change)} #${change.id}`;
        }
      }),
      ...approvals.map((approval) => {
        switch (approval._tag) {
          case "Token":
            return `${approval.spender} may take ${allowed(approval)} ${named(approval)}`;
          case "Nft":
            return `${approval.spender} may take ${named(approval)} #${approval.id}`;
          case "All":
            return `${approval.spender} may take all your ${named(approval)}`;
        }
      }),
      ...unread.map(({ token, id, spender }) => {
        const what = id === undefined ? token : `${token} #${id}`;
        return spender
          ? `What ${spender} may take of ${what} could not be read`
          : `${what} may move, and how much could not be read`;
      }),
    ];
  });

const { Deposit } = Erc4626;

anvil("guides/simulation", (it) => {
  it.effect("the shares a deposit would give, before any signature: nothing is written", () =>
    Effect.gen(function* () {
      const { alice, token: usdc, vault } = yield* setup;
      const requests = Counting.make();
      const previewed = yield* preview(usdc, vault, alice, 40n).pipe(requests.provide);
      assert.deepStrictEqual(previewed, { approved: true, shares: 40n });
      // the sender's code beside the calls, sent together, and no signer in context
      assert.deepStrictEqual(
        requests.requests.map((request) => request.method),
        ["eth_getCode", "eth_call"],
      );
      // the chain is as it was: the approval was never there
      assert.strictEqual(yield* Erc20(usdc).allowance(alice, vault), 0n);
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 3);
    }),
  );

  it.effect("what the user gives and gets, a line each, and why a deposit would fail", () =>
    Effect.gen(function* () {
      const { alice, token: usdc, vault } = yield* setup;
      const requests = Counting.make();
      const shown = yield* lines(depositCalls(usdc, vault, alice, 40n), alice).pipe(
        requests.provide,
      );
      const name = yield* Erc20(vault).symbol();
      // 40 units of a token with 18 decimals: what is given is rounded up, what is got down
      assert.deepStrictEqual(shown, [`-0.000001 TEST (${usdc})`, `+0 ${name} (${vault})`]);
      assert.strictEqual(requests.count("eth_simulateV1"), 1);
      // an approval alone moves nothing, and is a line
      const unit = 10n ** 18n;
      const allowing = (amount: bigint) => lines([Erc20(usdc).approve(vault, amount)], alice);
      assert.deepStrictEqual(yield* allowing((unit * 5n) / 2n), [
        `${vault} may take up to 2.5 TEST (${usdc})`,
      ]);
      assert.deepStrictEqual(yield* allowing(2n ** 256n - 1n), [
        `${vault} may take any amount of TEST (${usdc})`,
      ]);
      // less than what is shown is not shown as nothing, and a large amount is written in full
      assert.deepStrictEqual(yield* allowing(5n), [
        `${vault} may take up to 0.000001 TEST (${usdc})`,
      ]);
      assert.deepStrictEqual(yield* allowing(10n ** 35n), [
        `${vault} may take up to 100,000,000,000,000,000 TEST (${usdc})`,
      ]);
      const over = yield* Effect.flip(lines(depositCalls(usdc, vault, alice, CAP + 1n), alice));
      assert.match(
        over.message,
        /^The second call, deposit\(.*reverted: ERC4626ExceededMaxDeposit/,
      );
    }),
  );

  it.effect("what to show: the shares, the vault's own error, or a plain revert", () =>
    Effect.gen(function* () {
      const { alice, bob, token: usdc, vault } = yield* setup;
      assert.strictEqual(yield* quote(usdc, vault, alice, 40n), "You get 40 shares");
      assert.strictEqual(yield* quote(usdc, vault, alice, CAP + 1n), `The vault takes ${CAP} more`);
      // bob holds no token: the token's error is none the calls declare
      const text = yield* quote(usdc, vault, bob, 40n);
      assert.match(text, /^Call 1 would revert: /);
    }),
  );

  it.effect(
    "the two methods: the same results, and a gas limit per call with simulateV1 only",
    () =>
      Effect.gen(function* () {
        const { alice, token: usdc, vault } = yield* setup;
        const requests = Counting.make();
        const both = depositCalls(usdc, vault, alice, 40n);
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
        assert.deepStrictEqual(yield* limits(usdc, vault, alice, 40n), simulateV1.gas);
      }),
  );

  it.effect("a failure with no data: more ether than the sender has", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* setup;
      const balance = yield* Eth.getBalance(alice, "latest");
      const tooMuch = [
        { to: bob, value: 1n },
        { to: bob, value: balance },
      ];
      const override = yield* Effect.flip(
        Tx.simulate(tooMuch, { from: alice, method: "override" }),
      );
      assert.strictEqual(override._tag, "TxReverted");
      const reverted = override as Tx.Reverted<never>;
      assert.strictEqual(reverted.call, 1);
      assert.deepStrictEqual(
        [reverted.reason._tag, (reverted.reason as { readonly data?: string }).data],
        ["RevertUnknown", "0x"],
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
      const { alice, token: usdc, vault } = yield* setup;
      const { shares } = yield* preview(usdc, vault, alice, 40n);
      const gas = yield* limits(usdc, vault, alice, 40n);
      const receipts = yield* send(usdc, vault, alice, 40n);
      const [deposited] = Ev.decode(Deposit, receipts[1]!.logs);
      assert.strictEqual(deposited?.shares, shares);
      const sent = yield* Effect.forEach(receipts, (receipt) =>
        Eth.getTransactionByHash(receipt.transactionHash),
      );
      assert.deepStrictEqual<ReadonlyArray<bigint>>(
        sent.map((transaction) => transaction!.gas!),
        gas,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );
});
