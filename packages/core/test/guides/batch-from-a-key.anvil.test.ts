import { assert } from "@effect/vitest";
import { Effect, Logger, Option } from "effect";
import { type Address, Call, Delegation, Err, Ev, Erc20, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { deposit } from "../delegation/kit.ts";
import { anvil } from "../harness/anvil.ts";
import { Alice, bob, carol } from "../signer/local/kit.ts";
import { CAP, quickly, setup } from "../tx/kit.ts";

// The programs of `guides/batch-from-a-key`, run as the page has them, and the price on the page of
// `Tx.estimate`. Only what surrounds them differs: the key is anvil's first, and the token is the
// fixture.

// --- the page ---------------------------------------------------------------------------------

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;

/** Signs the calls as one transaction, and sends nothing. Keep what it gives. */
const sign = (calls: Calls) =>
  Effect.gen(function* () {
    const me = yield* Signer.address;
    const data = yield* Delegation.simple7702.encode(yield* Effect.forEach(calls, Call.encode));
    return yield* Signer.signTransaction({ to: me, data }).pipe(
      Tx.delegate(Delegation.simple7702.address),
    );
  });

/** Sends what was kept, and waits for its block. Run it again after a crash. */
const settle = (signed: Signer.Signed, calls: Calls) =>
  Effect.gen(function* () {
    yield* Eth.sendRawTransaction(signed.raw).pipe(
      // "already known", or "nonce too low" once it is mined: the wait says which
      Effect.catchTag("RpcError", (error) => Effect.logWarning(error.message)),
    );
    const [receipt] = yield* Tx.wait(Tx.fromSigned(signed), { errors: Err.of(calls) });
    return receipt;
  });

const priceOfBatch = (calls: Calls, me: Address.Address) =>
  Effect.gen(function* () {
    const data = yield* Delegation.simple7702.encode(yield* Effect.forEach(calls, Call.encode));
    return yield* Tx.estimate({ to: me, data }, { from: me }).pipe(
      Tx.delegate(Delegation.simple7702.address),
    );
  });

// --- its surroundings ---------------------------------------------------------------------------

const ready = Effect.tap(setup, () => AnvilNode.placeDelegate(Delegation.simple7702));

/** What a file or a row gives back. */
const kept = (signed: Signer.Signed) => JSON.parse(JSON.stringify(signed)) as Signer.Signed;

const transfersIn = (receipt: Tx.Receipt | undefined) => Ev.decode(Erc20.Transfer, receipt!.logs);

anvil("guides/batch-from-a-key", (it) => {
  it.effect("signs the batch, sends it later, and pays once however often it is run", () =>
    Effect.gen(function* () {
      const { token, alice } = yield* ready;
      const calls: Calls = [
        Erc20(token).transfer(bob.address, 5n),
        { to: carol.address, value: 7n },
        Erc20(token).transfer(carol.address, 6n),
      ];
      const before = yield* Eth.getBalance(carol.address, "latest");
      const price = yield* priceOfBatch(calls, alice);
      const signed = kept(yield* sign(calls));
      assert.strictEqual(yield* Erc20(token).balanceOf(bob.address), 0n);

      const receipt = yield* settle(signed, calls);
      const logs: Array<string> = [];
      const again = yield* settle(signed, calls).pipe(
        Effect.provide(
          Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
        ),
      );
      assert.isTrue(
        logs.some((line) => /level=WARN.*(nonce too low|already)/i.test(line)),
        logs[0],
      );
      assert.deepStrictEqual([receipt!.status, receipt!.type], ["success", "eip7702"]);
      assert.strictEqual(again!.transactionHash, receipt!.transactionHash);
      assert.strictEqual(yield* Erc20(token).balanceOf(bob.address), 5n);
      assert.strictEqual(yield* Eth.getBalance(carol.address, "latest"), before + 7n);
      // one transaction, for no more than what was said
      assert.lengthOf(price.fields, 1);
      assert.isTrue(receipt!.gasUsed * receipt!.effectiveGasPrice! <= price.maxFee);
      assert.lengthOf(transfersIn(receipt), 2);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("signs nothing that would revert", () =>
    Effect.gen(function* () {
      const calls = deposit(yield* ready, CAP + 1n);
      const error = yield* Effect.flip(sign(calls));
      assert.strictEqual(error._tag, "TxReverted");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a batch behind a revoke of the same key is a success that did nothing", () =>
    Effect.gen(function* () {
      const { token, alice } = yield* ready;
      yield* Delegation.set(Delegation.simple7702.address);
      const nonce = yield* Eth.getTransactionCount(alice, "latest");
      const pay = yield* Call.encode(Erc20(token).transfer(bob.address, 5n));
      const batch = { to: alice, data: yield* Delegation.simple7702.encode([pay]) };
      // the revoke takes two nonces, and the batch is signed for the one after
      const signed = yield* Signer.signTransaction(batch, { fields: { nonce: nonce + 2 } });
      yield* Delegation.revoke;
      const receipt = yield* settle(signed, [batch]);
      assert.strictEqual(receipt!.status, "success");
      assert.lengthOf(transfersIn(receipt), 0);
      const ran = yield* Delegation.of(alice).pipe(Call.block(receipt!.blockNumber));
      assert.isTrue(Option.isNone(ran));
    }).pipe(Effect.provide(Alice), quickly),
  );
});
