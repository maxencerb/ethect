import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer } from "effect";
import { Signer, SignOnly } from "../../../src/index.ts";
import { marker, written } from "../../harness/leaks.ts";

// The first account of anvil: its key is public.
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ADDRESS = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

const environment = (variables: Record<string, string>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: variables }));

const signers: Readonly<Record<string, Layer.Layer<Signer.Signer, Signer.Error>>> = {
  "Signer.privateKeyFromEnv": Signer.privateKeyFromEnv("PRIVATE_KEY"),
  "SignOnly.privateKeyFromEnv": SignOnly.privateKeyFromEnv("PRIVATE_KEY"),
};

describe.each(Object.entries(signers))("%s", (_, signer) => {
  const failureIn = (variables: Record<string, string>) =>
    Layer.build(signer).pipe(Effect.scoped, Effect.flip, Effect.provide(environment(variables)));

  it.effect("signs with the key of the variable", () =>
    Effect.gen(function* () {
      for (const value of [KEY, ` ${KEY}\n`]) {
        const address = yield* Signer.address.pipe(
          Effect.provide(signer.pipe(Layer.provide(environment({ PRIVATE_KEY: value })))),
        );
        assert.strictEqual(address.toLowerCase(), ADDRESS);
      }
    }),
  );

  it.effect("fails with the name of a variable that is not set, or is empty", () =>
    Effect.gen(function* () {
      for (const variables of [{}, { PRIVATE_KEY: "" }, { PRIVATE_KEY: " " }]) {
        const error = yield* failureIn(variables);
        assert.deepStrictEqual(error.reason, { _tag: "MissingKey", variable: "PRIVATE_KEY" });
        assert.strictEqual(
          error.message,
          "There is no private key: the variable PRIVATE_KEY is not set, or is empty",
        );
      }
    }),
  );

  it.effect("fails with the name of a variable that holds no key, and never its value", () =>
    Effect.gen(function* () {
      // a key that lost its last digit, one too large for the curve, and a word
      for (const value of [KEY.slice(0, -1), `0x${"ff".repeat(32)}`, marker]) {
        const error = yield* failureIn({ PRIVATE_KEY: value });
        assert.strictEqual(error.reason._tag, "InvalidKey");
        assert.isTrue(
          error.message.startsWith("The variable PRIVATE_KEY holds no private key: "),
          error.message,
        );
        assert.notInclude(written(error), value);
      }
    }),
  );
});
