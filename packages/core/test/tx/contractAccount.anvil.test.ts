/**
 * One call of an account that is a contract, whose wallet answers no transaction hash: sent as a
 * batch, so that a wait follows what the wallet says. And next to it, one call of an account that
 * was upgraded (EIP-7702), whose wallet is asked what it was asked before.
 */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Hex, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { Token } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { quickly, setup } from "./kit.ts";

/** What the wallet was asked, by method. */
const methods = (wallet: TestWallet.TestWallet) =>
  Effect.map(wallet.requests, (requests) => requests.map(({ method }) => method));

anvil("One call, with a wallet like Safe", (it) => {
  const world = Effect.gen(function* () {
    const kit = yield* setup;
    const wallet = yield* TestWallet.make({
      accounts: [kit.alice],
      permitted: true,
      like: TestWallet.profiles.safe,
    });
    const transfer = { to: kit.token, data: Token.transfer(kit.bob, 25n) };
    return { ...kit, wallet, transfer };
  });

  it.effect("is sent, and waited for by the id its owners sign", () =>
    Effect.gen(function* () {
      const { bob, token, wallet, transfer } = yield* world;
      const [pending, receipt] = yield* Effect.gen(function* () {
        const pending = yield* Tx.submit(transfer);
        const [receipt] = yield* Tx.wait(pending);
        return [pending, receipt!] as const;
      }).pipe(Effect.provide(Signer.wallet(wallet.provider)));

      assert.strictEqual(pending._tag, "Handle");
      assert.strictEqual(receipt.status, "success");
      // the id is the hash of no transaction: the node has never heard of it
      const id = pending._tag === "Handle" ? pending.id : "";
      assert.notStrictEqual(receipt.transactionHash, id);
      assert.isNull(yield* Eth.getTransactionByHash(id as Hex.Hex));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 25n);
    }).pipe(quickly),
  );

  it.effect("by Tx.send gives its receipt, and by a list one receipt per call", () =>
    Effect.gen(function* () {
      const { bob, token, wallet, transfer } = yield* world;
      yield* Effect.gen(function* () {
        assert.strictEqual((yield* Tx.send(transfer)).status, "success");
        const receipts = yield* Tx.send([transfer, transfer]);
        assert.isTrue(receipts.every(({ status }) => status === "success"));
      }).pipe(Effect.provide(Signer.wallet(wallet.provider)));
      assert.strictEqual(yield* Token(token).balanceOf(bob), 75n);
      assert.notInclude(yield* methods(wallet), "eth_sendTransaction");
    }).pipe(quickly),
  );

  it.effect("refuses a list with a deployment before any of it goes out", () =>
    Effect.gen(function* () {
      const { wallet, transfer } = yield* world;
      for (const batch of ["auto", "never"] as const) {
        const failure = yield* Tx.send([transfer, { data: "0x6000" }], { batch }).pipe(
          Effect.flip,
          Effect.provide(Signer.wallet(wallet.provider)),
        );
        assert.instanceOf(failure, Tx.Unsupported);
        assert.strictEqual(failure.reason._tag, "Creation");
        assert.include(failure.message, "Deploy.deterministic");
      }
      const asked = yield* methods(wallet);
      assert.notInclude(asked, "wallet_sendCalls");
      assert.notInclude(asked, "eth_sendTransaction");
    }).pipe(quickly),
  );

  it.effect("refuses transaction fields before anything is signed", () =>
    Effect.gen(function* () {
      const { wallet, transfer } = yield* world;
      const failure = yield* Tx.send(transfer, { fields: { gas: 100_000n } }).pipe(
        Effect.flip,
        Effect.provide(Signer.wallet(wallet.provider)),
      );
      assert.instanceOf(failure, Tx.Unsupported);
      assert.notInclude(yield* methods(wallet), "wallet_sendCalls");
    }).pipe(quickly),
  );
});

anvil("One call, with an account that was upgraded (EIP-7702)", (it) => {
  for (const name of ["ambire", "metamask"] as const) {
    it.effect(`by a wallet like ${TestWallet.profiles[name]._tag} is one eth_sendTransaction`, () =>
      Effect.gen(function* () {
        const { alice, bob, token } = yield* setup;
        yield* Anvil.setCode(alice, `0xef0100${"63".repeat(20)}`);
        const wallet = yield* TestWallet.make({
          accounts: [alice],
          permitted: true,
          like: TestWallet.profiles[name],
        });
        const receipt = yield* Tx.send(
          { to: token, data: Token.transfer(bob, 25n) },
          { from: alice, fields: { gas: 100_000n } },
        ).pipe(Effect.provide(Signer.wallet(wallet.provider)));
        assert.strictEqual(receipt.status, "success");
        // the wallet is asked nothing of what it can do: a locked one would open for it
        assert.deepStrictEqual(yield* methods(wallet), ["eth_chainId", "eth_sendTransaction"]);
        assert.strictEqual(receipt.from, alice);
      }).pipe(quickly),
    );
  }

  it.effect("goes as a transaction after a batch, which leaves the account as it was", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const transfer = { to: token, data: Token.transfer(bob, 1n) };
      yield* Effect.gen(function* () {
        // nobody asks the wallet for the batch: the next call comes as soon as it is in a block
        yield* Tx.submit([transfer, transfer]);
        yield* Chain.allMined;
        assert.strictEqual((yield* Tx.submit(transfer))._tag, "Transactions");
      }).pipe(Effect.provide(Signer.wallet(wallet.provider)));
    }).pipe(quickly),
  );
});
