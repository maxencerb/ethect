import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Address, Signer } from "../../src/index.ts";
import { todo } from "../../src/internal/todo.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

/** A signer that only holds accounts: everything else is not called here. */
const holding = (accounts: ReadonlyArray<Address.Address>) =>
  Effect.provideService(
    Signer.Signer,
    Signer.Signer.of({
      accounts: Effect.succeed(accounts),
      capabilities: () => todo("capabilities"),
      submit: () => todo("submit"),
      status: () => todo("status"),
      signMessage: () => todo("signMessage"),
      signTypedData: () => todo("signTypedData"),
      signTransaction: () => todo("signTransaction"),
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
