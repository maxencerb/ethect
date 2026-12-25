/** A sign-in that nobody answers: a phone that is closed, or a person who is away. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import * as Eip1193 from "../../src/transport/Eip1193.ts";
import * as Signer from "../../src/signer/Signer.ts";
import { Siwe } from "../../src/siwe.ts";

const alice = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const fields: Parameters<typeof Siwe.signIn>[0] = {
  domain: "example.com",
  uri: "https://example.com",
  chainId: 1,
  nonce: "32891756",
};

/** A wallet that gives its account, and answers a prompt as a test wants. It notes who is asked. */
const wallet = (sign: Effect.Effect<string>) =>
  Effect.gen(function* () {
    const asked: Array<readonly [string, number | undefined]> = [];
    const { provider } = yield* Eip1193.make((method) =>
      Effect.gen(function* () {
        asked.push([method, yield* Eip1193.Deadline]);
        if (method === "personal_sign") return yield* sign;
        return method === "eth_chainId" ? "0x1" : [alice];
      }),
    );
    return { asked, signer: Signer.wallet(provider) };
  });

describe("Siwe.signIn with a time limit", () => {
  it.effect("fails with `TimedOut` when nobody answers, and the wallet was told of the limit", () =>
    Effect.gen(function* () {
      const { asked, signer } = yield* wallet(Effect.never);
      const signing = yield* Effect.forkChild(
        Effect.flip(Siwe.signIn(fields, { timeout: "2 minutes" })).pipe(Effect.provide(signer)),
      );
      yield* TestClock.adjust("119 seconds");
      assert.isUndefined(signing.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(signing);
      assert.deepInclude(error, { _tag: "SignerError", reason: { _tag: "TimedOut" } });
      assert.include(error.message, "The wallet may still show its prompt");
      assert.deepStrictEqual(asked.at(-1), ["personal_sign", 120_000]);
    }),
  );

  it.effect("gives what was signed in time, and keeps a shorter limit that is around it", () =>
    Effect.gen(function* () {
      const signature = `0x${"12".repeat(65)}`;
      const { asked, signer } = yield* wallet(Effect.succeed(signature));
      const signed = yield* Siwe.signIn(fields, { timeout: "2 minutes" }).pipe(
        Effect.provideService(Eip1193.Deadline, 60_000),
        Effect.provide(signer),
      );
      assert.strictEqual(signed.signature, signature);
      assert.deepStrictEqual(asked.at(-1), ["personal_sign", 60_000]);
    }),
  );

  it.effect("counts the time the wallet takes to say which account it is", () =>
    Effect.gen(function* () {
      const { provider } = yield* Eip1193.make(() => Effect.never);
      const signing = yield* Siwe.signIn(fields, { timeout: "2 minutes" }).pipe(
        Effect.provide(Signer.wallet(provider)),
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("2 minutes");
      assert.deepInclude(signing.pollUnsafe(), { _tag: "Success" });
      const error = yield* Fiber.join(signing);
      assert.deepInclude(error, { _tag: "SignerError", reason: { _tag: "TimedOut" } });
    }),
  );

  it.effect("tells the wallet of no limit when there is none", () =>
    Effect.gen(function* () {
      const { asked, signer } = yield* wallet(Effect.succeed("0x12"));
      yield* Siwe.signIn(fields).pipe(Effect.provide(signer));
      assert.deepStrictEqual(asked.at(-1), ["personal_sign", undefined]);
    }),
  );

  it.effect.each(["120", Number.NaN, ""])("asks nobody when it is no duration: %j", (given) =>
    Effect.gen(function* () {
      const { asked, signer } = yield* wallet(Effect.never);
      const error = yield* Siwe.signIn(fields, { timeout: given as "2 minutes" }).pipe(
        Effect.provide(signer),
        Effect.flip,
      );
      assert.deepInclude(error, { _tag: "SiweMalformed", field: "timeout" });
      assert.strictEqual(
        error.message,
        `\`timeout\` is a duration, as "2 minutes" is, and "${given}" is not: nobody was asked`,
      );
      assert.deepStrictEqual(asked, []);
    }),
  );
});
