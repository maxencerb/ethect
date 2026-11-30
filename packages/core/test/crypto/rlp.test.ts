import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";
import { toRlp } from "viem";
import * as Rlp from "../../src/crypto/Rlp.ts";
import { Hex } from "../../src/index.ts";

const encoder = new TextEncoder();
const text = (value: string) => encoder.encode(value);
const hex = (item: Rlp.Item) => Hex.fromBytes(Rlp.encode(item));

/** Bytes, and lists of them nested to any depth. */
const Item: Schema.Codec<Rlp.Item> = Schema.Union([
  Schema.Uint8Array,
  Schema.Array(Schema.suspend(() => Item)),
]);

describe("Rlp", () => {
  // https://ethereum.org/en/developers/docs/data-structures-and-encoding/rlp/#examples
  it.each<readonly [name: string, item: Rlp.Item, encoded: string]>([
    ["the string dog", text("dog"), "0x83646f67"],
    ["the list of cat and dog", [text("cat"), text("dog")], "0xc88363617483646f67"],
    ["the empty string", text(""), "0x80"],
    ["the empty list", [], "0xc0"],
    ["the integer 0", Uint8Array.of(), "0x80"],
    ["the byte 0x00", Uint8Array.of(0), "0x00"],
    ["the byte 0x0f", Uint8Array.of(0x0f), "0x0f"],
    ["the integer 1024", Uint8Array.of(0x04, 0x00), "0x820400"],
    ["the sets of three", [[], [[]], [[], [[]]]], "0xc7c0c1c0c3c0c1c0"],
    [
      "a sentence of 56 bytes",
      text("Lorem ipsum dolor sit amet, consectetur adipisicing elit"),
      `0xb838${Hex.fromBytes(text("Lorem ipsum dolor sit amet, consectetur adipisicing elit")).slice(2)}`,
    ],
  ])("encodes %s as the wiki does", (_, item, encoded) => {
    assert.strictEqual(hex(item), encoded);
    assert.strictEqual(hex(item), toRlp(item as never));
  });

  it("writes a length that takes several bytes", () => {
    for (const length of [55, 56, 255, 256, 65_535, 65_536]) {
      const bytes = new Uint8Array(length).fill(0xab);
      assert.strictEqual(hex(bytes), toRlp(bytes), `${length} bytes`);
      assert.strictEqual(hex([bytes, bytes]), toRlp([bytes, bytes]), `a list of ${length} bytes`);
    }
  });

  it.prop("encodes nested lists as viem does", [Item], ([item]) => {
    assert.strictEqual(hex(item), toRlp(item as never));
  });
});
