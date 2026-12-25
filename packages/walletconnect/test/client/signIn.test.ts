/** A sign-in on a phone that nobody picks up, with the time limit of `Siwe.signIn`. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import { Siwe } from "@ethect/core/siwe";
import { connected } from "../harness/app.ts";
import { approving } from "../harness/wallet.ts";

const fields = {
  domain: "example.com",
  uri: "https://example.com",
  chainId: 1,
  nonce: "32891756",
};
const phone = connected({ namespaces: approving([1], undefined, { methods: ["personal_sign"] }) });

describe("Siwe.signIn with a time limit, on a phone", () => {
  it.effect("tells the phone when it is over, and fails with `TimedOut` then", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* phone;
      const signing = yield* Siwe.signIn(fields, { timeout: "2 minutes" }).pipe(
        Effect.provide(session.signer),
        Effect.flip,
        Effect.forkChild,
      );
      const asked = yield* wallet.next;
      assert.deepInclude(asked, { method: "personal_sign", expiryTimestamp: 120 });
      yield* TestClock.adjust("119 seconds");
      assert.isUndefined(signing.pollUnsafe());
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(signing);
      assert.deepInclude(error, { _tag: "SignerError", reason: { _tag: "TimedOut" } });
      assert.strictEqual(yield* Queue.size(wallet.inbox), 0);
    }),
  );

  it.effect("can be asked again, and takes the answer of the second time", () =>
    Effect.gen(function* () {
      const { session, wallet } = yield* phone;
      const signIn = Siwe.signIn(fields, { timeout: "1 minute" }).pipe(
        Effect.provide(session.signer),
      );
      const first = yield* Effect.forkChild(Effect.flip(signIn));
      const late = yield* wallet.next;
      yield* TestClock.adjust("1 minute");
      assert.strictEqual((yield* Fiber.join(first))._tag, "SignerError");

      const second = yield* Effect.forkChild(signIn);
      const asked = yield* wallet.next;
      // a wallet that did not read the limit answers the first question after all
      yield* late.succeed(`0x${"11".repeat(65)}`);
      yield* asked.succeed(`0x${"22".repeat(65)}`);
      assert.strictEqual((yield* Fiber.join(second)).signature, `0x${"22".repeat(65)}`);
    }),
  );
});
