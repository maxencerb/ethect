import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { type Address, Delegation, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { Probe, Token } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { alice as account, keyOf } from "../signer/local/kit.ts";
import { fees, quickly } from "./kit.ts";

const NOWHERE = `0x${"9b".repeat(20)}` as Address.Address;

const alice = account.address;
const Key = Signer.privateKey(keyOf(account));
const Wallet = Layer.unwrap(
  Effect.map(TestWallet.make({ accounts: [alice] }), (wallet) => Signer.wallet(wallet.provider)),
);

anvil("a payment where there is no contract", (it) => {
  const signers = [
    ["a key", Key],
    ["TestSigner", TestSigner.layer()],
    ["a wallet", Wallet],
  ] as const;
  for (const [name, layer] of signers) {
    it.effect(`${name}: fails, and the ether stays`, () =>
      Effect.gen(function* () {
        const before = yield* Eth.getBalance(alice, "latest");
        const requests = Counting.make();
        const pay = { to: NOWHERE, data: Probe.pay(), value: 10n ** 18n };
        const error = yield* Effect.flip(Tx.send(pay)).pipe(
          Effect.provide(layer),
          requests.provide,
        );
        assert.instanceOf(error, Tx.NoContract);
        assert.deepStrictEqual([error.to, error.chainId], [NOWHERE, 31337]);
        assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
        assert.strictEqual(yield* Eth.getBalance(alice, "latest"), before);
        assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), 0);
        assert.strictEqual(yield* Eth.getBalance(NOWHERE, "latest"), 0n);
        // sent as raw bytes, it is what was asked for
        const data = Probe.pay.selector;
        yield* Tx.send({ to: NOWHERE, data, value: 1n }).pipe(Effect.provide(layer));
        assert.strictEqual(yield* Eth.getBalance(NOWHERE, "latest"), 1n);
      }).pipe(quickly),
    );
  }

  it.effect("after a signature that was mined: the send says so, with its receipt", () =>
    Effect.gen(function* () {
      const token = yield* deploy(TokenCode);
      const calls = [
        Token(token).mint(alice, 5n),
        { to: NOWHERE, data: Probe.pay(), value: 1n },
      ] as const;
      const error = yield* Effect.flip(Tx.send(calls, { batch: "never" }));
      assert.instanceOf(error, Tx.Partial);
      assert.instanceOf(error.cause, Tx.NoContract);
      assert.strictEqual(error.cause.to, NOWHERE);
      assert.strictEqual(error.failedAt, 1);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.deepStrictEqual(
        error.sent.hashes,
        error.receipts.map((receipt) => receipt.transactionHash),
      );
      assert.include(error.message, "1 call went out, and the second did not: There is no");
      assert.strictEqual(yield* Token(token).balanceOf(alice), 5n);
      assert.strictEqual(yield* Eth.getBalance(NOWHERE, "latest"), 0n);
    }).pipe(Effect.provide(Key), quickly),
  );
});

anvil("a call to the account that sends", (it) => {
  it.effect("is refused until the account runs a contract, and once it stopped", () =>
    Effect.gen(function* () {
      const probe = yield* deploy(ProbeCode);
      const call = Probe(alice).set(5n);
      const refused = Effect.gen(function* () {
        const requests = Counting.make();
        const error = yield* Effect.flip(Tx.send(call)).pipe(requests.provide);
        assert.instanceOf(error, Tx.NoContract);
        assert.strictEqual(error.to, alice);
        assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
      });
      yield* refused;
      const first = yield* Tx.send(call).pipe(Tx.delegate(probe));
      assert.strictEqual(first.logs.length, 1);
      const next = yield* Tx.send(call);
      assert.strictEqual(next.logs.length, 1);
      yield* Delegation.revoke;
      yield* refused;
      // a note to oneself
      yield* Tx.send({ to: alice, data: "0x68656c6c6f" });
    }).pipe(Effect.provide(Key), quickly),
  );
});

anvil("a contract that is there", (it) => {
  it.effect("is asked for once, whatever is sent to it", () =>
    Effect.gen(function* () {
      const token = yield* deploy(TokenCode);
      const requests = Counting.make();
      yield* Effect.gen(function* () {
        for (let index = 0; index < 3; index++) yield* Tx.send(Token(token).mint(alice, 1n));
      }).pipe(requests.provide);
      assert.strictEqual(requests.count("eth_getCode"), 1);
      assert.strictEqual(yield* Token(token).balanceOf(alice), 3n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("is there while its deployment is pending", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const deployment = yield* Tx.submit(
        { data: TokenCode.creation },
        { fields: { gas: 3_000_000n, nonce: 0, ...fees } },
      );
      // the first contract of the first of the accounts
      const token = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
      const mint = yield* Tx.submit(Token(token).mint(alice, 1n), {
        fields: { gas: 200_000n, nonce: 1, ...fees },
      });
      yield* Chain.mine();
      yield* Tx.wait(deployment);
      yield* Tx.wait(mint);
      assert.strictEqual(yield* Token(token).balanceOf(alice), 1n);
    }).pipe(Effect.provide(Key), quickly),
  );
});
