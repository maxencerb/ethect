import { assert, describe, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";
import { RpcError, Signer } from "@ethect/core";
import { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { failure } from "../../src/client/provider.ts";

const message = "What went wrong";

/** Every tag of each class: one that is added does not compile without a row. */
const sessions: Record<WalletConnect.Error["reason"]["_tag"], WalletConnect.Error["reason"]> = {
  NoAnswer: { _tag: "NoAnswer" },
  Unsupported: { _tag: "Unsupported" },
  InvalidUri: { _tag: "InvalidUri" },
  InvalidOption: { _tag: "InvalidOption" },
  Ended: { _tag: "Ended" },
  Closed: { _tag: "Closed" },
  Storage: { _tag: "Storage" },
};
const relays: Record<Relay.Error["reason"]["_tag"], Relay.Error["reason"]> = {
  Unreachable: { _tag: "Unreachable" },
  Unconfirmed: { _tag: "Unconfirmed" },
  ProjectId: { _tag: "ProjectId" },
  Refused: { _tag: "Refused" },
  TooLong: { _tag: "TooLong" },
  InvalidOption: { _tag: "InvalidOption" },
  Closed: { _tag: "Closed" },
  Storage: { _tag: "Storage" },
};
const errors = [
  ...Object.values(sessions).map((reason) => new WalletConnect.Error({ reason, message })),
  ...Object.values(relays).map((reason) => new Relay.Error({ reason, message })),
].map((error) => [`${error._tag} ${error.reason._tag}`, error] as const);

describe("the reason of a failure", () => {
  it.effect.each(errors)("%s is caught by its tag, and by no other", ([, error]) =>
    Effect.gen(function* () {
      const failing: Effect.Effect<never, WalletConnect.Error | Relay.Error> = Effect.fail(error);
      const tag = error.reason._tag;
      const caughtBy = (tags: ReadonlyArray<string>) =>
        Effect.result(
          Effect.catchReasons(
            failing,
            error._tag,
            Object.fromEntries(tags.map((each) => [each, () => Effect.succeed(each)])),
          ),
        );
      assert.deepStrictEqual(yield* caughtBy([tag]), Result.succeed(tag));
      const others = Object.keys({ ...sessions, ...relays }).filter((each) => each !== tag);
      assert.deepStrictEqual(yield* caughtBy(others), Result.fail(error));
    }),
  );

  it.each(errors)("%s is what `reasonOf` reads in the failure of a signer", (_, error) => {
    const rejection = failure(error);
    const of = (cause?: RpcError.RpcError) =>
      WalletConnect.reasonOf(
        new Signer.Error({ reason: { _tag: "Unknown" }, message, ...(cause && { cause }) }),
      );
    assert.deepStrictEqual(Option.getOrThrow(of(RpcError.fromWire(rejection))), error.reason);
    // the failure of the wallet, or of a node
    assert.isTrue(Option.isNone(of(RpcError.fromWire({ code: -32603, message }))));
    assert.isTrue(Option.isNone(of()));
    for (const text of [error.message, String(error), rejection.message]) {
      assert.notInclude(text, "[object");
    }
  });
});
