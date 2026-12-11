import { assert } from "@effect/vitest";
import { Effect, Logger, Option, Schedule } from "effect";
import { Abi, Address, Call, Contract, Erc20, Erc4626, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, quickly, setup } from "../tx/kit.ts";

// The programs of `guides/transactions`, run as the page has them. Only what surrounds them
// differs: the node is the one of the harness, the key is anvil's first, and the token and the
// vault are the fixtures. The vault takes `CAP` at most.

// --- the page ---------------------------------------------------------------------------------

// The standard, and the error this vault reverts with.
const Vault = Contract.extend(
  Erc4626,
  Abi.parse(["error ERC4626ExceededMaxDeposit(address receiver, uint256 assets, uint256 max)"]),
);

// `deposit.ts`
const deposit = (usdc: Address.Address, vault: Address.Address, amount: bigint) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    // Two calls. Each is signed, sent, and waited for until it is in a block.
    const receipts = yield* Tx.send([
      { to: usdc, data: Erc20.approve(vault, amount) },
      { to: vault, data: Vault.deposit(amount, me) },
    ]);
    return receipts.map((receipt) => receipt.transactionHash);
  });

// "When it fails"
const outcome = (usdc: Address.Address, vault: Address.Address, amount: bigint) =>
  deposit(usdc, vault, amount).pipe(
    Effect.map((hashes) => `Deposited in ${hashes.length} transactions`),
    // The user said no in the wallet. Nothing was sent.
    Effect.catchTag("SignerRejected", () => Effect.succeed("You refused to sign")),
    // The vault reverted with its own error: typed, with its fields.
    Effect.catchReason("TxReverted", "ERC4626ExceededMaxDeposit", (reason) =>
      Effect.succeed(`The vault takes ${reason.max} more`),
    ),
    // Whatever is left: every failure has a message.
    Effect.catch((error) => Effect.succeed(error.message)),
  );

// "One step at a time"
const steps = (calls: ReadonlyArray<Call.Call<unknown, unknown>>) =>
  Effect.gen(function* () {
    // How many signatures the calls take. Nothing is signed.
    const plan = yield* Tx.plan(calls);
    for (const step of plan) {
      // One signature. It returns as soon as the transactions are sent.
      const pending = yield* Tx.submit(step);
      yield* Effect.log(`Sent: ${Tx.toJson(pending)}`); // plain data: it can be stored
      // In a block, three deep.
      yield* Tx.wait(pending, { confirmations: 3 });
    }
    return plan.length;
  });

// --- what surrounds it ------------------------------------------------------------------------

/** The addresses the page takes: the fixture token as its USDC, and the vault over it. */
const addresses = Effect.map(setup, ({ alice, token, vault }) => ({
  alice,
  usdc: token,
  vault,
  shares: Call.read({ to: vault, data: Erc4626.balanceOf(alice) }),
}));

anvil("guides/transactions", (it) => {
  it.effect(
    "deposit.ts: an approval and a deposit, two transactions, the requests of the page",
    () =>
      Effect.gen(function* () {
        const { alice, usdc, vault, shares } = yield* addresses;
        const before = yield* Eth.getTransactionCount(alice, "latest");
        const counting = Counting.make();
        const hashes = yield* deposit(usdc, vault, 40n).pipe(counting.provide);
        assert.lengthOf(hashes, 2);
        assert.strictEqual(yield* shares, 40n);
        assert.strictEqual(yield* Eth.getTransactionCount(alice, "latest"), before + 2);
        // The requests of "Under the hood", in the order the page lists them. First what sends:
        const methods = counting.requests.map((request) => request.method);
        assert.deepStrictEqual(methods.slice(0, 7), [
          "eth_chainId",
          "eth_getBlockByNumber",
          "eth_simulateV1",
          "eth_maxPriorityFeePerGas",
          "eth_getTransactionCount",
          "eth_sendRawTransaction",
          "eth_sendRawTransaction",
        ]);
        // Then the wait, which asks for the receipts first. The node of the test mines a
        // transaction as it takes it: when both are in a block by then, the send is over at nine
        // requests, and no block was watched. A node that has not mined the second one yet is
        // asked more, at the next head: only the two receipts are held here, whatever its pace.
        const waiting = counting.requests.slice(7, 9);
        assert.deepStrictEqual(
          waiting.map((request) => request.method),
          ["eth_getTransactionReceipt", "eth_getTransactionReceipt"],
        );
        const receiptsOf = waiting.map((request) => (request.params as ReadonlyArray<unknown>)[0]);
        assert.sameMembers(receiptsOf, [...hashes]);
      }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a deposit above the cap fails with the vault's error, and nothing is sent", () =>
    Effect.gen(function* () {
      const { alice, usdc, vault, shares } = yield* addresses;
      const before = yield* Eth.getTransactionCount(alice, "pending");
      assert.strictEqual(yield* outcome(usdc, vault, CAP + 1n), `The vault takes ${CAP} more`);
      // found while the gas of both calls was measured: not even the approval went out
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
      assert.strictEqual(yield* outcome(usdc, vault, CAP), "Deposited in 2 transactions");
      assert.strictEqual(yield* shares, CAP);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a user who refuses is `SignerRejected`: nothing was sent", () =>
    Effect.gen(function* () {
      const { alice, usdc, vault } = yield* addresses;
      const before = yield* Eth.getTransactionCount(alice, "pending");
      const wallet = yield* TestWallet.make({ accounts: [alice], approve: () => false });
      const refused = outcome(usdc, vault, 40n).pipe(
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      assert.strictEqual(yield* refused, "You refused to sign");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), before);
    }).pipe(quickly),
  );

  it.effect("the error of another contract is unknown until it is given to extend", () =>
    Effect.gen(function* () {
      const { alice, vault } = yield* addresses;
      // No approval: the vault fails with the token's ERC20InsufficientAllowance.
      const undeclared = yield* Effect.flip(
        Tx.send({ to: vault, data: Vault.deposit(40n, alice) }),
      );
      assert.strictEqual(
        undeclared._tag === "TxReverted" && undeclared.reason._tag,
        "RevertUnknown",
      );
      const Declared = Contract.extend(
        Vault,
        Abi.parse([
          "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
        ]),
      );
      const declared = yield* Effect.flip(
        Tx.send({ to: vault, data: Declared.deposit(40n, alice) }),
      );
      assert.strictEqual(
        declared._tag === "TxReverted" &&
          declared.reason._tag === "ERC20InsufficientAllowance" &&
          declared.reason.needed,
        40n,
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one step at a time: a plan, a signature that returns at once, a wait", () =>
    Effect.gen(function* () {
      const { alice, usdc, vault, shares } = yield* addresses;
      const lines: Array<string> = [];
      const logger = Logger.make<unknown, void>(({ message }) => {
        lines.push(Array.isArray(message) ? message.join(" ") : String(message));
      });
      // Three blocks deep takes two more blocks: one is mined every 30 ms beside the test.
      yield* Effect.forkScoped(Effect.repeat(Chain.mine(), Schedule.spaced("30 millis")));
      const calls = [
        { to: usdc, data: Erc20.approve(vault, 40n) },
        { to: vault, data: Vault.deposit(40n, alice) },
      ];
      // a key signs both calls at one step
      assert.strictEqual(yield* steps(calls).pipe(Effect.provide(Logger.layer([logger]))), 1);
      assert.strictEqual(yield* shares, 40n);
      // what `submit` gave is plain JSON: two hashes, with their nonces, sender and chain
      const text = lines[0]!.replace("Sent: ", "");
      const written = JSON.parse(text) as Record<string, unknown>;
      assert.strictEqual(written["_tag"], "Transactions");
      // the sender in EIP-55, as every address is written
      assert.deepStrictEqual(
        [written["from"], written["chainId"]],
        [Address.checksum(alice), 31337],
      );
      // read back, it is waited for again: both are three blocks deep already
      const stored = Option.getOrThrow(Tx.fromJson(text));
      assert.deepStrictEqual(stored._tag === "Transactions" && stored.hashes.length, 2);
      assert.strictEqual(stored.from, alice);
      assert.lengthOf(yield* Tx.wait(stored, { confirmations: 3 }), 2);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
