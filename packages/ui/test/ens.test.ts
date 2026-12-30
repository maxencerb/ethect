/** The name and the picture that ENS has for an account. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, type Option } from "effect";
import { type Transport, TransportError } from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import * as WalletUi from "../src/WalletUi.ts";
import { alice } from "./app.ts";

type Lookup = Effect.Effect<Option.Option<string>, Transport.Error>;

/** What is found of alice, whose name and whose record of a picture are these. */
const found = (name: Lookup, avatar: Lookup = Effect.succeedNone) =>
  WalletUi.ens(alice).pipe(
    Effect.provide(Layer.mock(Ens.Ens, { name: () => name, avatar: () => avatar })),
  );
const named = Effect.succeedSome("alice.eth");
const offline = Effect.fail(
  new TransportError.TransportError({
    reason: { _tag: "Unreachable" },
    message: "The node cannot be reached",
  }),
);

describe("the profile of an account", () => {
  it.effect("is its name, and the picture of that name", () =>
    Effect.gen(function* () {
      const picture = "https://alice.example/me.png";
      assert.deepStrictEqual(yield* found(named, Effect.succeedSome(picture)), {
        name: "alice.eth",
        picture,
      });
      assert.deepStrictEqual(yield* found(named), { name: "alice.eth" });
      assert.deepStrictEqual(yield* found(Effect.succeedNone), {});
    }),
  );

  it.effect("is the name alone when the picture cannot be read, and fails when nothing can", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* found(named, offline), { name: "alice.eth" });
      assert.strictEqual((yield* Effect.flip(found(offline)))._tag, "TransportError");
    }),
  );

  it.effect("has a picture that is in the record, or at an https address, and no other", () =>
    Effect.gen(function* () {
      const drawn = "data:image/svg+xml;base64,PHN2Zy8+";
      const upper = "HTTPS://alice.example/me.png";
      for (const picture of [drawn, upper]) {
        const { picture: given } = yield* found(named, Effect.succeedSome(picture));
        assert.strictEqual(given, picture);
      }
      for (const picture of [
        "http://alice.example/me.png",
        "http://192.168.1.1/reboot",
        "HTTP://alice.example/me.png",
        " http://alice.example/me.png",
        "ftp://alice.example/me.png",
        "me.png",
      ]) {
        const profile = yield* found(named, Effect.succeedSome(picture));
        assert.deepStrictEqual(profile, { name: "alice.eth" }, picture);
      }
    }),
  );
});
