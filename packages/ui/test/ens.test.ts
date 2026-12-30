/** The name and the picture that ENS has for an account. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Abi, Address, Eip1193, Fn } from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import { MockProvider, TestEns } from "@ethect/core/testing";
import * as WalletUi from "../src/WalletUi.ts";
import { alice } from "./app.ts";

/** What is found of alice, whose name has this text at `avatar`. */
const withRecord = (avatar?: string) =>
  WalletUi.ens(alice).pipe(
    Effect.provide(
      TestEns.layer({
        "alice.eth": { address: alice, ...(avatar !== undefined && { text: { avatar } }) },
      }),
    ),
  );

const reverse = Fn.view("reverseWithGateways", {
  inputs: [Abi.bytes, Abi.uint256, Abi.array(Abi.string)],
  outputs: [Abi.string, Abi.address, Abi.address],
});

/** What is found of alice at a node that answers these calls and refuses the others. */
const atNode = (...answers: ReadonlyArray<MockProvider.Handler>) =>
  WalletUi.ens(alice).pipe(
    Effect.provide(
      Ens.layer().pipe(
        Layer.provide(Eip1193.layer(MockProvider.make(answers))),
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
  );

describe("the profile of an account", () => {
  it.effect("is its name, and the picture of that name", () =>
    Effect.gen(function* () {
      const picture = "https://alice.example/me.png";
      assert.deepStrictEqual(yield* withRecord(picture), { name: "alice.eth", picture });
      assert.deepStrictEqual(yield* withRecord(), { name: "alice.eth" });
      const nobody = WalletUi.ens(alice).pipe(Effect.provide(TestEns.layer({})));
      assert.deepStrictEqual(yield* nobody, {});
    }),
  );

  it.effect("is the name alone when the picture cannot be read, and fails when nothing can", () =>
    Effect.gen(function* () {
      const answer = Effect.succeed(["alice.eth", Address.zero, Address.zero] as const);
      const named = MockProvider.read(reverse, () => answer, { at: "any" });
      assert.deepStrictEqual(yield* atNode(named), { name: "alice.eth" });
      assert.strictEqual((yield* Effect.flip(atNode()))._tag, "RpcError");
    }),
  );

  it.effect("has no picture when the record is at an http address of somebody", () =>
    Effect.gen(function* () {
      const profile = yield* withRecord("http://alice.example/me.png");
      assert.deepStrictEqual(profile, { name: "alice.eth" });
    }),
  );
});
