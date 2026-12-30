import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import { keyOf } from "../../src/protocol/hex.ts";
import * as Keys from "../../src/protocol/keys.ts";
import * as Uri from "../../src/protocol/uri.ts";

const secret = "0653ca620c7b4990392e1c53c4a51c14a2840cd20f0f1524cf435b17b6fe988c";
const key = keyOf(secret)!;
const topic = Keys.topicOf(key);
const now = 1_798_069_190;
const written = `wc:${topic}@2?expiryTimestamp=${now + 300}&relay-protocol=irn&symKey=${secret}`;

/** What a text is refused with. */
const refused = (text: string) => {
  const read = Uri.read(text, now);
  assert.isTrue(Result.isFailure(read), text);
  const error = Result.getOrThrow(Result.flip(read));
  assert.strictEqual(error.reason._tag, "InvalidUri");
  assert.notInclude(JSON.stringify(error) + error.message, secret);
  return error.message;
};

describe("the code", () => {
  it("is written as every wallet reads it", () => {
    assert.strictEqual(Uri.write({ topic, key, expiry: now + 300 }), written);
  });

  it("is read back", () => {
    const { expiry, topic: read } = Result.getOrThrow(Uri.read(written, now));
    assert.deepStrictEqual([read, expiry], [topic, now + 300]);
  });

  it("is read however an app writes it", () => {
    for (const text of [
      ` ${written}\n`,
      written.replace("wc:", "wc://"),
      written.replace("wc:", "wc:/"),
      written.replace("@2?", "@2/?"),
      `${written}&methods=wc_sessionAuthenticate&unknown=1`,
      // an old app gives no expiry, nor the name of the relay
      `wc:${topic}@2?symKey=${secret}`,
    ]) {
      assert.strictEqual(Result.getOrThrow(Uri.read(text, now)).expiry, now + 300, text);
    }
  });

  it("is refused with what to do about it", () => {
    assert.include(refused("https://example.com"), 'one starts with "wc:"');
    assert.include(
      refused(`wc:${topic}@1?bridge=https%3A%2F%2Fexample.com&key=${secret}`),
      "version 1",
    );
    assert.include(refused(`wc:${topic}@2?relay-protocol=irn`), "has no key");
    assert.include(refused(`wc:${"00".repeat(32)}@2?symKey=${secret}`), "it was changed");
    assert.include(refused(written.replace("irn", "waku")), '"waku"');
    const old = refused(written.replace(String(now + 300), String(now)));
    assert.include(old, "too old");
    // the code has the time of the app: its clock may be the one that is wrong
    assert.include(old, "that of this device, or that of the app's");
  });
});
