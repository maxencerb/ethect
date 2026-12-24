import { assert, describe, it } from "@effect/vitest";
import { shown, written } from "../../src/contract/internal/text.ts";

describe("a value as text", () => {
  it("is the same text for the same value, whatever the order of the fields", () => {
    assert.strictEqual(written({ b: 1n, a: ["x", true] }), '{"a":["x",true],"b":"1"}');
    assert.strictEqual(written([]), "[]");
    assert.strictEqual(written({}), "{}");
    assert.strictEqual(shown(1n), "1");
    assert.strictEqual(shown([1n, 2n], 66), '["1","2"]');
  });

  it("stops where a message has enough of it", () => {
    let read = 0;
    const counted = new Proxy(
      Array.from({ length: 1_000 }, (_, index) => BigInt(index)),
      {
        get: (items, key, self) => {
          if (/^\d+$/.test(String(key))) read++;
          return Reflect.get(items, key, self) as unknown;
        },
      },
    );
    const text = shown(counted, 66);
    assert.isAbove(text.length, 66);
    assert.isBelow(read, 20);
    assert.isTrue(
      written(Array.from({ length: 1_000 }, (_, index) => BigInt(index))).startsWith(text),
    );
    // inside a struct, and in the fields of one
    assert.isBelow(shown({ all: Array.from({ length: 1_000 }, () => 1n) }, 66).length, 90);
    const wide = Object.fromEntries(Array.from({ length: 1_000 }, (_, index) => [`f${index}`, 1n]));
    assert.isBelow(shown(wide, 66).length, 90);
  });
});
