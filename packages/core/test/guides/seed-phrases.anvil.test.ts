import { assert } from "@effect/vitest";
import { Config, ConfigProvider, Effect, Layer, Redacted } from "effect";
import { Signer, Tx } from "../../src/index.ts";
import { Mnemonic } from "../../src/mnemonic.ts";
import { english } from "../../src/mnemonic/wordlists/english.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import { quickly } from "../tx/kit.ts";

// The programs of `guides/seed-phrases`, run as the page has them. Only the node and the phrase
// differ: the node is the anvil of the test, and the phrase is the one its accounts are of.

const environment = (MNEMONIC: string) =>
  ConfigProvider.layer(ConfigProvider.fromUnknown({ MNEMONIC }));

const words = "test test test test test test test test test test test junk";

const Accounts = Layer.unwrap(
  Effect.gen(function* () {
    const typed = yield* Config.Redacted("MNEMONIC");
    const phrase = yield* Mnemonic.make(typed, english);
    return Mnemonic.signer(phrase, { paths: [Mnemonic.path(0), Mnemonic.path(1)] });
  }),
);

/** The text of the field, checked: the phrase, or what to say under the field. */
const read = (field: string) =>
  Mnemonic.make(Redacted.make(field), english).pipe(
    Effect.mapError(({ reason, message }) => {
      if (reason === "UnknownWord") return message;
      if (reason === "WordCount") return "A phrase has 12, 15, 18, 21 or 24 words.";
      return "These words are not a phrase: look for a wrong one, or two that are swapped.";
    }),
  );

anvil("guides/seed-phrases", (it) => {
  it.effect("the first account funds the second, which sends back", () =>
    Effect.gen(function* () {
      const [alice, bob] = yield* Eth.accounts();
      const before = yield* Eth.getBalance(bob!, "latest");
      const receipt = yield* Effect.gen(function* () {
        const [first, second] = yield* Signer.accounts;
        yield* Tx.send({ to: second!, value: 10n ** 16n });
        return yield* Tx.send({ to: first!, value: 10n ** 15n }, { from: second! });
      }).pipe(Effect.provide(Accounts), Effect.provide(environment(words)));
      assert.strictEqual(receipt.from, bob);
      assert.strictEqual(receipt.to, alice);
      const spent = 10n ** 15n + receipt.gasUsed * receipt.effectiveGasPrice!;
      assert.strictEqual(yield* Eth.getBalance(bob!, "latest"), before + 10n ** 16n - spent);
    }).pipe(quickly),
  );

  it.effect("a phrase with a mistake stops there, and the failure says where", () =>
    Effect.gen(function* () {
      const mistyped = words.replace("test test test", "test test tset");
      const failure = yield* Effect.flip(
        Signer.accounts.pipe(Effect.provide(Accounts), Effect.provide(environment(mistyped))),
      );
      assert.strictEqual(failure._tag, "MnemonicError");
      assert.strictEqual(failure.message, "Word 3 of 12 is not in the English word list");
    }),
  );

  it.effect("what a user types: put right, or a problem to show", () =>
    Effect.gen(function* () {
      const typed = yield* read(`  ${words.replace("test", "Test").replaceAll(" ", "\n ")} `);
      assert.strictEqual(Redacted.value(typed), words);
      assert.strictEqual(
        yield* Effect.flip(read("test tset")),
        "A phrase has 12, 15, 18, 21 or 24 words.",
      );
      assert.strictEqual(
        yield* Effect.flip(read(words.replace("junk", "test"))),
        "These words are not a phrase: look for a wrong one, or two that are swapped.",
      );
      assert.strictEqual(
        yield* Effect.flip(read(words.replace("junk", "jnuk"))),
        "Word 12 of 12 is not in the English word list",
      );
    }),
  );
});
