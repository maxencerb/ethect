import { assert } from "@effect/vitest";
import { type Context, Effect, type Layer } from "effect";
import {
  type Address,
  type Call,
  Erc20,
  Erc4626,
  type Signer,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { CAP, quickly, setup } from "../tx/kit.ts";

// The files of `guides/service`, taken from the page: the service, and its layer over a vault.

interface SavingsError {
  readonly _tag: "SavingsError";
  readonly message: string;
}
interface Savings {
  readonly heldBy: (owner: Address.Address) => Effect.Effect<bigint, SavingsError>;
  readonly deposit: (amount: bigint) => Effect.Effect<void, SavingsError>;
}
interface Guide {
  readonly Savings: Context.Key<"app/Savings", Savings>;
  readonly SavingsLive: (
    vault: Address.Address,
  ) => Layer.Layer<
    "app/Savings",
    never,
    Transport.Transport | Call.Reader | Signer.Signer | Signer.Sender
  >;
}

anvil("guides/service", (it) => {
  it.effect("its methods need nothing, and fail with the error of the app", () =>
    Effect.gen(function* () {
      const { Savings, SavingsLive } = yield* programs<Guide>("guides/service", [
        "savings.ts",
        "savings-live.ts",
      ]);
      const { alice, token, vault } = yield* setup;
      yield* Erc20(token).approve(vault, 1000n).pipe(Tx.send);

      const savings = yield* Savings.pipe(Effect.provide(SavingsLive(vault)));
      yield* savings.deposit(40n);
      assert.strictEqual(yield* Erc4626(vault).balanceOf(alice), 40n);

      // the vault takes no more than its cap, and has no `convertToAssets`
      const failures = yield* Effect.all([
        Effect.flip(savings.deposit(CAP)),
        Effect.flip(savings.heldBy(alice)),
      ]);
      for (const failure of failures) {
        assert.strictEqual(failure._tag, "SavingsError");
        assert.match(failure.message, /revert/);
      }
    }).pipe(Effect.provide(Alice), quickly),
  );
});
