import { assert, describe, it } from "@effect/vitest";
import { Config, ConfigProvider, Effect, Layer, Redacted } from "effect";
import { Signer, SignOnly } from "../../../src/index.ts";
import { marker, written } from "../../harness/leaks.ts";

// The first account of anvil: its key is public.
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ADDRESS = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

const environment = (variables: Record<string, string>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: variables }));

const signers: Readonly<Record<string, Layer.Layer<Signer.Signer, Signer.Error>>> = {
  "Signer.privateKeyConfig": Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY")),
  "SignOnly.privateKeyConfig": SignOnly.privateKeyConfig(Config.Redacted("PRIVATE_KEY")),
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

  it.effect("a variable whose name goes on after its own is another one", () =>
    Effect.gen(function* () {
      for (const PRIVATE_KEY of [undefined, ""]) {
        const variables = {
          PRIVATE_KEY_PASSWORD: marker,
          ...(PRIVATE_KEY === "" && { PRIVATE_KEY }),
        };
        const error = yield* failureIn(variables);
        assert.deepStrictEqual(error.reason, { _tag: "MissingKey", variable: "PRIVATE_KEY" });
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
          error.message.startsWith("There is no private key in the variable PRIVATE_KEY: "),
          error.message,
        );
        assert.notInclude(written(error), value);
      }
    }),
  );
});

it.effect("a Config that throws on the key fails, and the error it threw is left behind", () =>
  Effect.gen(function* () {
    const reading = Config.Redacted("KEYSTORE").pipe(
      Config.map((text) => Redacted.make(String(JSON.parse(Redacted.value(text)).key))),
    );
    const error = yield* Layer.build(Signer.privateKeyConfig(reading)).pipe(
      Effect.scoped,
      Effect.flip,
      Effect.provide(environment({ KEYSTORE: marker })),
    );
    assert.strictEqual(error.reason._tag, "InvalidKey");
    assert.strictEqual(
      error.message,
      "There is no private key: the Config threw on what is in the variable KEYSTORE",
    );
    // `JSON.parse` quotes what it cannot read
    assert.notInclude(written(error), marker);
  }),
);

it.effect("the Config of a key is any: a default, a nested name, one that asks for nothing", () =>
  Effect.gen(function* () {
    const signer = Signer.privateKeyConfig(
      Config.Redacted("PRIVATE_KEY").pipe(Config.withDefault(Redacted.make(KEY))),
    );
    const address = yield* Signer.address.pipe(
      Effect.provide(signer.pipe(Layer.provide(environment({})))),
    );
    assert.strictEqual(address.toLowerCase(), ADDRESS);
    const failureOf = (config: Config.Config<Redacted.Redacted<string>>) =>
      Layer.build(Signer.privateKeyConfig(config)).pipe(
        Effect.scoped,
        Effect.flip,
        Effect.provide(environment({})),
      );
    // the name is the one the environment has, whichever way the Config says it
    const nested = yield* failureOf(Config.Redacted("KEY").pipe(Config.nested("SIGNER")));
    assert.deepStrictEqual(nested.reason, { _tag: "MissingKey", variable: "SIGNER_KEY" });
    // no variable is missing
    const empty = yield* failureOf(Config.succeed(Redacted.make("")));
    assert.strictEqual(empty.reason._tag, "InvalidKey");
    assert.isTrue(empty.message.startsWith("There is no private key in the Config: "));
  }),
);
