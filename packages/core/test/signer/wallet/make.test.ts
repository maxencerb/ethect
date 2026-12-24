import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Scope } from "effect";
import { Signer } from "../../../src/index.ts";
import { make } from "../../../src/signer/wallet/make.ts";
import { alice, bob, gives, HASH, node, submission, wallet } from "./scripted.ts";

// what capabilities are forgotten on, and what a subscription item arrives as
const EVENTS = ["accountsChanged", "message"];

/** A wallet on `chainId` that holds one account and sends transactions. */
const holding = (account: string, chainId: string) =>
  wallet({
    eth_accounts: gives([account]),
    eth_chainId: gives(chainId),
    eth_sendTransaction: gives(HASH),
  });

const listeners = (provider: ReturnType<typeof wallet>) =>
  EVENTS.map((event) => provider.listenerCount(event));

describe("the services of a wallet signer, built from a provider", () => {
  it.effect("are the services Signer.wallet provides", () =>
    Effect.gen(function* () {
      const provider = holding(alice, "0x1");
      const { signer, sender } = yield* make(provider);
      assert.deepStrictEqual(yield* signer.accounts, [alice]);
      assert.deepStrictEqual(yield* sender.accounts, [alice]);
      const viaLayer = Signer.accounts.pipe(Effect.provide(Signer.wallet(provider)));
      assert.deepStrictEqual(yield* viaLayer, [alice]);
    }),
  );

  it.effect("lives in the scope it is built in: one per wallet, each closed on its own", () =>
    Effect.gen(function* () {
      // what follows a connection does this each time the connected wallet changes
      const first = holding(alice, "0x1");
      const second = holding(bob, "0xa");
      const firstScope = yield* Scope.make();
      const secondScope = yield* Scope.make();
      const one = yield* Scope.provide(make(first), firstScope);
      const two = yield* Scope.provide(make(second, { onWrongChain: "fail" }), secondScope);
      assert.deepStrictEqual(listeners(first), [1, 0]);
      assert.deepStrictEqual(listeners(second), [1, 0]);

      // each asks its own wallet
      assert.deepStrictEqual(yield* one.signer.accounts, [alice]);
      assert.deepStrictEqual(yield* two.sender.accounts, [bob]);
      yield* one.sender.submit(submission);
      const error = yield* Effect.flip(two.sender.submit(submission));
      assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "ChainMismatch");

      // the wallet changes: the first signer is closed, and the second is as it was
      yield* Scope.close(firstScope, Exit.void);
      assert.deepStrictEqual(listeners(first), [0, 0]);
      assert.deepStrictEqual(listeners(second), [1, 0]);
      yield* two.sender.submit({ ...submission, chainId: 10 });
      yield* Scope.close(secondScope, Exit.void);
      assert.deepStrictEqual(listeners(second), [0, 0]);
    }).pipe(node()),
  );

  it.effect("puts no listener on a provider before its effect runs", () =>
    Effect.gen(function* () {
      const provider = holding(alice, "0x1");
      // neither the layer nor the effect does anything until it is built
      const layer = Signer.wallet(provider);
      const building = make(provider);
      assert.deepStrictEqual(listeners(provider), [0, 0]);
      assert.deepStrictEqual(provider.requests, []);
      yield* Effect.scoped(Effect.andThen(building, Effect.void));
      yield* Signer.accounts.pipe(Effect.provide(layer));
      assert.deepStrictEqual(listeners(provider), [0, 0]);
    }),
  );

  it.effect("removes its listeners when the scope closes on a failure, or is interrupted", () =>
    Effect.gen(function* () {
      const provider = holding(alice, "0x1");
      const failed = yield* Effect.exit(
        Effect.scoped(Effect.andThen(make(provider), Effect.fail("the program failed"))),
      );
      assert.isTrue(Exit.isFailure(failed));
      assert.deepStrictEqual(listeners(provider), [0, 0]);
      const interrupted = yield* Effect.exit(
        Effect.scoped(Effect.andThen(make(provider), Effect.interrupt)),
      );
      assert.isTrue(Exit.isFailure(interrupted));
      assert.deepStrictEqual(listeners(provider), [0, 0]);
    }),
  );
});
