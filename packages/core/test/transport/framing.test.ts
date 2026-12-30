import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";
import * as Framing from "../../src/transport/framing.ts";

const encoder = new TextEncoder();

/** Feeds `bytes` to a splitter in chunks cut at the given positions. */
const split = (framing: Framing.Framing, bytes: Uint8Array, cuts: ReadonlyArray<number>) => {
  const feed = framing.splitter(Infinity);
  const bounds = [
    0,
    ...cuts.map((cut) => cut % (bytes.length + 1)).sort((a, b) => a - b),
    bytes.length,
  ];
  return bounds.slice(1).flatMap((end, index) => feed(bytes.subarray(bounds[index], end)) ?? []);
};

describe("framing", () => {
  it("a WebSocket frame is one text", () => {
    const feed = Framing.messages.splitter(Infinity);
    assert.deepStrictEqual(feed('{"id":1}'), ['{"id":1}']);
    assert.deepStrictEqual(feed(encoder.encode('{"id":2}')), ['{"id":2}']);
  });

  it("a stream is split on values, not on chunks or lines", () => {
    const feed = Framing.stream.splitter(Infinity);
    assert.deepStrictEqual(feed('{"a":"}{\\""}{"b":[1,{"c":2}]}\n[{"d":1}'), [
      '{"a":"}{\\""}',
      '{"b":[1,{"c":2}]}',
    ]);
    assert.deepStrictEqual(feed(',{"e":2}]'), ['\n[{"d":1},{"e":2}]']);
  });

  it("what closes nothing is a text of its own, and what follows it is read", () => {
    const feed = Framing.stream.splitter(Infinity);
    assert.deepStrictEqual(feed('{"a":1}}{"b":2}'), ['{"a":1}', "}", '{"b":2}']);
    assert.deepStrictEqual(feed(']\n{"c":3}'), ["]", '\n{"c":3}']);
  });

  it("a text that is longer than what is read is none, whether it ended or not", () => {
    for (const framing of [Framing.messages, Framing.stream]) {
      assert.deepStrictEqual(framing.splitter(8)('{"id":1}'), ['{"id":1}']);
      assert.isUndefined(framing.splitter(8)('{"id":10}'));
      assert.isUndefined(framing.splitter(8)('{"id":"ab'));
    }
    // what is read of a stream is counted for one text, over all of its chunks
    const feed = Framing.stream.splitter(8);
    assert.deepStrictEqual(feed('{"a":1}{"b":2}{"c"'), ['{"a":1}', '{"b":2}']);
    assert.deepStrictEqual(feed(":3}"), ['{"c":3}']);
    assert.deepStrictEqual(feed('{"d":'), []);
    assert.isUndefined(feed("1234"));
  });

  it.prop(
    "a stream yields the values written to it, however it is cut",
    [
      Schema.Array(
        Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Array(Schema.Finite)])),
      ),
      Schema.Array(Schema.Literals(["", "\n", " \r\n"])),
      Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    ],
    ([values, separators, cuts]) => {
      const text = values
        .map(
          (value, index) =>
            JSON.stringify(value) + (separators[index % (separators.length || 1)] ?? ""),
        )
        .join("");
      // cutting bytes also cuts multi-byte characters in two
      const texts = split(Framing.stream, encoder.encode(text), cuts);
      assert.deepStrictEqual(
        texts.map((text) => JSON.parse(text)),
        JSON.parse(JSON.stringify(values)),
      );
    },
  );
});
