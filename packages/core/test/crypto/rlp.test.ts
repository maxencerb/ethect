import { assert, describe, it } from "@effect/vitest";
import { Result, Schema } from "effect";
import { fromRlp, toRlp } from "viem";
import * as Rlp from "../../src/crypto/Rlp.ts";
import { Hex } from "../../src/index.ts";
import { ok } from "./keys.ts";
import { nested } from "../harness/nested.ts";

const encoder = new TextEncoder();
const text = (value: string) => encoder.encode(value);
const hex = (item: Rlp.Item) => Hex.fromBytes(Rlp.encode(item));

/** An item with its bytes as hex: what two decoders are compared by. */
const plain = (item: Rlp.Item | Hex.Hex | ReadonlyArray<unknown>): unknown =>
  typeof item === "string"
    ? item
    : item instanceof Uint8Array
      ? Hex.fromBytes(item)
      : item.map((each) => plain(each as Rlp.Item));

/** Why bytes are not RLP. Decoding them has to fail. */
const refusal = (bytes: Uint8Array) => {
  const error = ok(Result.flip(Rlp.decode(bytes)));
  assert.strictEqual(error._tag, "RlpError");
  return error.message;
};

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
    ["the byte 0x7f", Uint8Array.of(0x7f), "0x7f"],
    ["the byte 0x80", Uint8Array.of(0x80), "0x8180"],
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

  it("writes the length of a list on each side of 55, and in several bytes", () => {
    // one item of `inner` bytes, each 0x80 or above: with its header, a payload of `payload`
    for (const [inner, payload] of [
      [53, 54],
      [54, 55],
      [55, 56],
      [253, 255],
      [254, 256],
      [65_532, 65_535],
      [65_533, 65_536],
    ] as const) {
      const list = [new Uint8Array(inner).fill(0xcd)];
      assert.strictEqual(hex(list), toRlp(list), `a list of ${payload} bytes`);
      // nested, the header of the inner list is part of the outer one's payload
      const nested = [list, [], [[]], Uint8Array.of()];
      assert.strictEqual(hex(nested), toRlp(nested as never), `${payload} bytes, nested`);
    }
    assert.strictEqual(hex([new Uint8Array(54).fill(0xcd)]).slice(0, 6), "0xf7b6");
    assert.strictEqual(hex([new Uint8Array(55).fill(0xcd)]).slice(0, 8), "0xf838b7");
  });

  it("writes `before` ahead of the encoding, in the same bytes", () => {
    const item = [text("cat"), [Uint8Array.of(), text("dog")]];
    assert.strictEqual(
      Hex.fromBytes(Rlp.encode(item, Uint8Array.of(2))),
      `0x02${hex(item).slice(2)}`,
    );
    assert.strictEqual(Hex.fromBytes(Rlp.encode(text("dog"), Uint8Array.of())), hex(text("dog")));
  });

  it.prop("encodes nested lists as viem does", [Item], ([item]) => {
    assert.strictEqual(hex(item), toRlp(item as never));
  });

  it.prop("decodes what it encodes, as viem does", [Item], ([item]) => {
    const encoded = Rlp.encode(item);
    const decoded = ok(Rlp.decode(encoded));
    assert.deepStrictEqual(plain(decoded), plain(item));
    // viem reads `0x` as no bytes, and refuses to decode one byte of it
    if (encoded.length > 1) assert.deepStrictEqual(plain(decoded), plain(fromRlp(encoded)));
  });

  it("decodes a length that takes several bytes", () => {
    for (const length of [55, 56, 255, 256, 65_535, 65_536]) {
      const list = [new Uint8Array(length).fill(0xab), [Uint8Array.of()]];
      assert.deepStrictEqual(plain(ok(Rlp.decode(Rlp.encode(list)))), plain(list));
    }
  });

  it.each<readonly [name: string, bytes: Hex.Hex, why: string]>([
    ["no byte", "0x", "no bytes"],
    ["a byte below 0x80 with a length", "0x8100", "single byte below 0x80"],
    ["a length of 1 written after its own size", "0xb801ff", "more bytes than it takes"],
    ["a length of 55 written after its own size", `0xb837${"ab".repeat(55)}`, "more bytes"],
    ["a length that starts with a zero", `0xb90038${"ab".repeat(56)}`, "more bytes"],
    ["a list whose length of 1 is written after its size", "0xf801c0", "more bytes"],
    ["bytes after the item", "0x83646f6700", "more follows"],
    ["bytes after a list", "0xc0c0", "more follows"],
    ["bytes shorter than their length", "0x83646f", "longer than the bytes"],
    ["a list shorter than its length", "0xc883636174", "longer than the bytes"],
    ["an item longer than the list that holds it", "0xc283646f67", "longer than the bytes"],
    ["a length cut short", "0xb9ff", "longer than the bytes"],
    ["lists nested 65 deep", Hex.fromBytes(nested(65)), "is a list 65 deep"],
    ["a length that no file has", `0xbf${"ff".repeat(8)}`, "longer than the bytes"],
  ])("refuses %s", (_, bytes, why) => {
    assert.include(refusal(ok(Hex.toBytesResult(bytes))), why);
  });

  it("refuses an encoding cut at any byte, and one that goes on", () => {
    const encoded = Rlp.encode([text("cat"), [[], [new Uint8Array(60).fill(0xab)]], text("dog")]);
    for (let end = 0; end < encoded.length; end++) refusal(encoded.subarray(0, end));
    refusal(Uint8Array.of(...encoded, 0));
  });

  // The innermost list holds this many bytes, so that each length around it takes as many bytes.
  const sizes = [
    ["as short as they go", 0],
    ["that say their length in one byte", 56],
    ["that say it in three", 65_536],
  ] as const;

  it.each(sizes)("decodes lists 64 deep, and none deeper: lists %s", (_, held) => {
    const deepest = nested(64, held);
    assert.deepStrictEqual(Rlp.encode(ok(Rlp.decode(deepest))), deepest);
    const deeper = nested(65, held);
    // the list that is refused is the innermost one
    const at = deeper.length - nested(1, held).length;
    assert.strictEqual(
      refusal(deeper),
      `The item at byte ${at} is a list 65 deep, and 64 is the most`,
    );
  });

  // a list says at most 255 in one byte: so many levels take more
  it.each([
    [10_000, 0],
    [10_000, 65_536],
    [1_000_000, 0],
    [1_000_000, 65_536],
  ])("refuses lists nested deeper than a stack goes: %i around %i bytes", (levels, held) => {
    assert.include(refusal(nested(levels, held)), "is a list 65 deep");
  });

  it.prop("decodes nothing that it would write another way", [Schema.Uint8Array], ([bytes]) => {
    const decoded = Rlp.decode(bytes);
    if (Result.isSuccess(decoded)) assert.deepStrictEqual(Rlp.encode(decoded.success), bytes);
  });
});
