/** A signature that nobody gives: a phone that is closed, or a person who is away. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Eip1193, Signer } from "../../src/index.ts";
import { MockProvider, TestSigner, TestWallet } from "../../src/testing.ts";

const [alice] = TestSigner.accounts;
const order: Signer.TypedData = {
  domain: { name: "Exchange" },
  types: { Order: [{ name: "amount", type: "uint256" }] },
  primaryType: "Order",
  message: { amount: 5n },
};
type Options = Parameters<typeof Signer.signMessage>[1];

const node = Eip1193.layer(MockProvider.make(MockProvider.node()));

/** Its user answers a prompt with `approve`. `asked` holds the methods the page sent it. */
const wallet = (approve: () => Effect.Effect<boolean>) =>
  Effect.gen(function* () {
    const { provider } = yield* TestWallet.make({ accounts: [alice], permitted: true, approve });
    const asked: Array<string> = [];
    const request: typeof provider.request = (given) => {
      asked.push(given.method);
      return provider.request(given);
    };
    return { asked, signer: Signer.wallet({ ...provider, request }) };
  });

describe.each([
  ["signMessage", (options?: Options) => Signer.signMessage("I agree", options)],
  ["signTypedData", (options?: Options) => Signer.signTypedData(order, options)],
] as const)("Signer.%s with a time limit", (_, sign) => {
  it.effect("fails with `TimedOut` when nobody answers, and says that the prompt may stay", () =>
    Effect.gen(function* () {
      const { signer } = yield* wallet(() => Effect.never);
      const signing = yield* sign({ timeout: "2 minutes" }).pipe(
        Effect.provide(signer),
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("119 seconds");
      assert.isUndefined(signing.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(signing);
      assert.deepInclude(error, { _tag: "SignerError", reason: { _tag: "TimedOut" } });
      assert.strictEqual(
        error.message,
        "Nobody signed before the time limit was over. The wallet may still show its prompt, if it was asked: a signature given there now reaches nobody",
      );
    }).pipe(Effect.provide(node)),
  );

  it.effect("waits for as long as the person takes when there is none", () =>
    Effect.gen(function* () {
      const { signer } = yield* wallet(() => Effect.as(Effect.sleep("3 hours"), true));
      const signing = yield* Effect.forkChild(Effect.exit(sign().pipe(Effect.provide(signer))));
      yield* TestClock.adjust("179 minutes");
      assert.isUndefined(signing.pollUnsafe());
      yield* TestClock.adjust("1 minute");
      assert.isDefined(signing.pollUnsafe());
    }).pipe(Effect.provide(node)),
  );

  it.effect.each(["120", Number.NaN, ""])("asks nobody when it is no duration: %j", (given) =>
    Effect.gen(function* () {
      const { asked, signer } = yield* wallet(() => Effect.never);
      const error = yield* sign({ timeout: given as "2 minutes" }).pipe(
        Effect.provide(signer),
        Effect.flip,
      );
      assert.deepInclude(error, { _tag: "SignerError", reason: { _tag: "Unknown" } });
      assert.strictEqual(
        error.message,
        `\`timeout\` is a duration, as "2 minutes" is, and "${given}" is not: nobody was asked`,
      );
      assert.deepStrictEqual(asked, []);
    }).pipe(Effect.provide(node)),
  );

  it.effect("tells a wallet that can hear it, and gives what was signed in time", () =>
    Effect.gen(function* () {
      const signature = `0x${"12".repeat(65)}`;
      const told: Array<number | undefined> = [];
      const { provider } = yield* Eip1193.make((method) =>
        Effect.gen(function* () {
          if (method === "eth_accounts") return [alice];
          told.push(yield* Eip1193.Deadline);
          return signature;
        }),
      );
      const signed = Effect.provide(sign({ timeout: "2 minutes" }), Signer.wallet(provider));
      assert.strictEqual(yield* signed, signature);
      assert.deepStrictEqual(told, [120_000]);
    }),
  );
});

it.effect("a key signs the same with a time limit", () =>
  Effect.gen(function* () {
    assert.strictEqual(
      yield* Signer.signMessage("I agree", { timeout: "1 second" }),
      yield* Signer.signMessage("I agree"),
    );
  }).pipe(Effect.provide(Signer.privateKey(TestSigner.keys[0]))),
);
