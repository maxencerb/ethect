import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Call, Fn, type Hex, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import { Token, Vault } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import { CAP, quickly, setup } from "../tx/kit.ts";

/** Takes ether, and reverts when there is data: a contract with `receive` and no `fallback`. */
const TILL = `0x${"7e".repeat(20)}` as Address.Address;
const TILL_CODE: Hex.Hex = "0x36156008575f5ffd5b00";

/** The codes of one app, 29 bytes, and what puts them on a call. */
const codes = Call.attribution(["bc_b7k3p9da"]);
const suffix = Effect.map(codes, Call.suffix);

anvil("Call.suffix", (it) => {
  it.effect("the transaction ends with the codes, and does what it did", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const receipt = yield* Token(token)
        .transfer(bob, 10n)
        .pipe(yield* suffix, Tx.send);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 10n);
      const transaction = yield* Eth.getTransactionByHash(receipt.transactionHash);
      const data = yield* Fn.encodeCall(Token.transfer(bob, 10n));
      assert.strictEqual(transaction?.input, `${data}${(yield* codes).slice(2)}`);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("a revert has its typed reason", () =>
    Effect.gen(function* () {
      const { alice, vault } = yield* setup;
      const error = yield* Vault(vault)
        .deposit(CAP + 1n, alice)
        .pipe(yield* suffix, Tx.send, Effect.flip);
      assert.strictEqual(
        error._tag === "TxReverted" && error.reason._tag,
        "ERC4626ExceededMaxDeposit",
      );
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  for (const method of ["override", "simulateV1"] as const) {
    it.effect(`a simulation runs them and decodes the results (${method})`, () =>
      Effect.gen(function* () {
        const { alice, token, vault } = yield* setup;
        const calls = [Token(token).approve(vault, 40n), Vault(vault).deposit(40n, alice)] as const;
        const said = yield* suffix;
        const { results } = yield* Tx.simulate([said(calls[0]), said(calls[1])], {
          from: alice,
          method,
        });
        assert.deepStrictEqual(results, [true, 40n]);
      }),
    );
  }

  it.effect("they cost the gas of their bytes, and more on ether alone", () =>
    Effect.gen(function* () {
      const { bob, token } = yield* setup;
      const said = yield* suffix;
      const more = (call: Call.Call<any, any>) =>
        Effect.gen(function* () {
          yield* Tx.send(call); // the first writes storage that was empty
          const plain = yield* Tx.send(call);
          return (yield* Tx.send(said(call))).gasUsed - plain.gasUsed;
        });
      assert.strictEqual(yield* more({ to: token, data: Token.transfer(bob, 1n) }), 452n);
      assert.strictEqual(yield* more({ to: bob, value: 1n }), 1_130n);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );

  it.effect("ether alone to a contract that takes no data reverts, before it is sent", () =>
    Effect.gen(function* () {
      const { alice } = yield* setup;
      yield* Anvil.setCode(TILL, TILL_CODE);
      const pay = { to: TILL, value: 1n };
      assert.strictEqual((yield* Tx.send(pay)).status, "success");
      const nonce = yield* Eth.getTransactionCount(alice, "pending");
      const error = yield* Tx.send((yield* suffix)(pay)).pipe(Effect.flip);
      assert.strictEqual(error._tag, "TxReverted");
      assert.strictEqual(yield* Eth.getTransactionCount(alice, "pending"), nonce);
    }).pipe(Effect.provide(TestSigner.layer()), quickly),
  );
});
