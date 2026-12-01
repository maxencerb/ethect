import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Signer } from "../../src/index.ts";

/** What this test never calls: reaching it is a defect. */
const unused = (name: string): Effect.Effect<never> =>
  Effect.die(new Error(`${name} is not called by this test`));

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

/** A signer that only holds accounts: everything else is not called here. */
const holding = (accounts: ReadonlyArray<Address.Address>) =>
  Effect.provideService(
    Signer.Signer,
    Signer.Signer.of({
      accounts: Effect.succeed(accounts),
      capabilities: () => unused("capabilities"),
      submit: () => unused("submit"),
      status: () => unused("status"),
      signMessage: () => unused("signMessage"),
      signTypedData: () => unused("signTypedData"),
      signTransaction: () => unused("signTransaction"),
    }),
  );

describe("Signer", () => {
  it.effect("accounts are those of the signer in context", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* holding([alice, bob])(Signer.accounts), [alice, bob]);
    }),
  );

  it.effect("address is the first account", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* holding([alice, bob])(Signer.address), alice);
    }),
  );

  it.effect("address fails as a value when the signer holds no account", () =>
    Effect.gen(function* () {
      const error = yield* holding([])(Effect.flip(Signer.address));
      assert.strictEqual(error._tag, "SignerError");
      assert.strictEqual(error.reason, "Unauthorized");
      assert.strictEqual(error.message, "The signer holds no account");
    }),
  );
});
