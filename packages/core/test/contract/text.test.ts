import { assert, describe, it } from "@effect/vitest";
import { inLine, shown, written } from "../../src/contract/internal/text.ts";

describe("a value as text", () => {
  it("is the same text for the same value, whatever the order of the fields", () => {
    assert.strictEqual(written({ b: 1n, a: ["x", true] }), '{"a":["x",true],"b":"1"}');
    assert.strictEqual(written([]), "[]");
    assert.strictEqual(written({}), "{}");
    assert.strictEqual(shown(1n), "1");
    assert.strictEqual(shown([1n, 2n], 66), '["1","2"]');
  });

  it("ends, for a value that holds itself", () => {
    const list: Array<unknown> = [1n];
    list.push(list, { list });
    assert.strictEqual(written(list), '["1",null,{"list":null}]');
    // the same value twice, side by side, is written twice
    const one = { a: 1n };
    assert.strictEqual(written([one, one]), '[{"a":"1"},{"a":"1"}]');
  });

  it("is between quotes in a message, unless it is hex", () => {
    assert.strictEqual(shown(""), '""');
    assert.strictEqual(shown("b, c"), '"b, c"');
    assert.strictEqual(shown("0xAb01"), "0xAb01");
    assert.strictEqual(shown("0x"), "0x");
    assert.strictEqual(shown("0xyz"), '"0xyz"');
    assert.strictEqual(shown(`0x${"ab".repeat(500)}`, 66), `0x${"ab".repeat(500)}`.slice(0, 67));
    assert.isBelow(shown("a".repeat(100_000), 66).length, 70);
    assert.isBelow(shown({ name: "a".repeat(100_000) }, 66).length, 90);
  });

  it("holds no character that ends a line, colors a terminal or turns the text around", () => {
    const codes = [
      0x00, 0x0a, 0x0d, 0x1b, 0x7f, 0x85, 0x9b, 0x061c, 0x200e, 0x2028, 0x202e, 0x2066,
    ];
    for (const code of codes) {
      const text = `a${String.fromCodePoint(code)}b`;
      for (const written of [shown(text), shown([text]), shown({ [text]: 1 })]) {
        assert.isFalse(written.includes(text), code.toString(16));
        assert.include(written, `"a<U+${code.toString(16).toUpperCase().padStart(4, "0")}>b"`);
      }
    }
    assert.strictEqual(inLine("a\nb"), "a<U+000A>b");
    // a quote ends no text, and a backslash that is there is no code of a character
    assert.strictEqual(shown('a"b\\n\\u000a\n'), '"a\\"b\\\\n\\\\u000a<U+000A>"');
    // half a character has no other form
    assert.strictEqual(shown("a\ud83d"), '"a<U+D83D>"');
    // what people write stays: accents, other scripts, an emoji made of several
    assert.strictEqual(shown("été 日本 👩‍🚀"), '"été 日本 👩‍🚀"');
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
