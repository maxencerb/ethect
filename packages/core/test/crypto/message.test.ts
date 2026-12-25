import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { hashMessage } from "viem";
import * as Message from "../../src/crypto/Message.ts";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import * as Signature from "../../src/crypto/Signature.ts";
import { Hex } from "../../src/index.ts";
import { accounts, ok, Whole } from "./keys.ts";

describe("Message", () => {
  it("hashes a text behind the prefix of EIP-191", () => {
    assert.strictEqual(
      ok(Message.digest("hello world")),
      "0xd9eba16ed0ecae432b71fe008c98cc872bb4cc214d3220a36f365326cf807d68",
    );
  });

  it.prop("hashes a text as viem does", [Schema.String], ([text]) => {
    assert.strictEqual(ok(Message.digest(text)), hashMessage(text));
  });

  it.prop("hashes raw bytes as viem does", [Whole], ([raw]) => {
    assert.strictEqual(ok(Message.digest({ raw })), hashMessage({ raw }));
  });

  it("takes a text as its UTF-8 bytes, and counts them in the prefix", () => {
    for (const text of [
      "",
      "héllo wörld",
      "こんにちは",
      "🦊",
      "a\nb",
      "0x1234",
      "x".repeat(1000),
    ]) {
      assert.strictEqual(ok(Message.digest(text)), hashMessage(text), text.slice(0, 16));
      assert.strictEqual(
        ok(Message.digest(text)),
        ok(Message.digest({ raw: Hex.fromUtf8(text) })),
        text.slice(0, 16),
      );
    }
    // hex in a text is text: only `raw` is bytes
    assert.notStrictEqual(ok(Message.digest("0x1234")), ok(Message.digest({ raw: "0x1234" })));
  });

  it.effect.each(accounts)("signed, is what viem's account signs for $address", (account) =>
    Effect.gen(function* () {
      for (const message of ["hello world", { raw: "0x68656c6c6f20776f726c64" }] as const) {
        const digest = ok(Message.digest(message));
        const signature = Signature.toHex(ok(Secp256k1.sign(digest, account.key)));
        const expected = yield* Effect.promise(() => account.viem.signMessage({ message }));
        assert.strictEqual(signature, expected);
      }
    }),
  );

  it("refuses raw bytes that are not hex", () => {
    // half a byte would be signed as another message than the one given
    for (const raw of ["0xzz", "hello", "", "0x123"]) {
      const failure = ok(Result.flip(Message.digest({ raw: raw as Hex.Hex })));
      assert.strictEqual(failure._tag, "InvalidHexError");
    }
  });
});
