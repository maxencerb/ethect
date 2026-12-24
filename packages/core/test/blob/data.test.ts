import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { fromBlobs, toBlobs } from "viem";
import { Blob, type Hex } from "../../src/index.ts";

/** The bytes of data a blob holds. */
const ROOM = 4096 * 31;

/** Bytes that are all different from their neighbours, with a zero and an `0x80` at the end. */
const bytesOf = (size: number) =>
  Uint8Array.from({ length: size }, (_, at) =>
    at === size - 1 ? 0 : at === size - 2 ? 0x80 : (at * 7 + 1) % 256,
  );

const read = (blobs: ReadonlyArray<Hex.Hex>) => Result.getOrThrow(Blob.toBytesResult(blobs));

describe("bytes as blobs", () => {
  it.each([1, 2, 30, 31, 32, 62, 1000, ROOM - 2, ROOM - 1, ROOM + 1, 2 * ROOM - 1, 200_000])(
    "%i bytes are the blobs viem makes, and are read back",
    (size) => {
      const data = bytesOf(size);
      const blobs = Blob.fromBytes(data);
      assert.deepStrictEqual(blobs, toBlobs({ data, to: "hex" }));
      assert.deepStrictEqual(read(blobs), data);
      assert.deepStrictEqual(fromBlobs({ blobs, to: "bytes" }), data);
    },
  );

  it.each([ROOM, 2 * ROOM])("%i bytes fill their blobs, and one more says so", (size) => {
    const data = bytesOf(size);
    const blobs = Blob.fromBytes(data);
    assert.strictEqual(blobs.length, size / ROOM + 1);
    assert.strictEqual(blobs.at(-1), `0x0080${"00".repeat(131_070)}`);
    assert.deepStrictEqual(read(blobs), data);
  });

  it("no byte is one blob, where viem throws", () => {
    const blobs = Blob.fromBytes(new Uint8Array());
    assert.deepStrictEqual(blobs, [`0x0080${"00".repeat(131_070)}`]);
    assert.deepStrictEqual(read(blobs), new Uint8Array());
  });

  it("a blob is 128 kB, and costs as much gas", () => {
    const [blob] = Blob.fromBytes(bytesOf(3));
    assert.strictEqual(BigInt((blob!.length - 2) / 2), Blob.gasPerBlob);
  });
});

describe("blobs that are not of fromBytes", () => {
  const [full, last] = Blob.fromBytes(bytesOf(ROOM + 5)) as [Hex.Hex, Hex.Hex];
  const at = (blob: Hex.Hex, byte: number, value: string): Hex.Hex =>
    `0x${blob.slice(2, 2 + 2 * byte)}${value}${blob.slice(4 + 2 * byte)}`;

  it.effect.each([
    ["no blob", [], "The last blob does not say where the data ends"],
    ["one that is short", [last.slice(0, -2) as Hex.Hex], "blobs[0] is not 131072 bytes of hex"],
    ["no hex", [full, "blob" as Hex.Hex], "blobs[1] is not 131072 bytes of hex"],
    ["the last one missing", [full], "The last blob does not say where the data ends"],
    ["in another order", [last, full], "The last blob does not say where the data ends"],
    ["with one more after the end", [last, `0x${"00".repeat(131_072)}`], "The last blob does not"],
    ["with data in front of a field", [at(last, 32, "01")], "blobs[0] holds data where"],
    ["with an end that is no end", [at(last, 6, "81")], "The last blob does not say where"],
  ] as ReadonlyArray<readonly [string, ReadonlyArray<Hex.Hex>, string]>)(
    "%s",
    ([, blobs, message]) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(Blob.toBytes(blobs));
        assert.isTrue(error instanceof Blob.Error);
        assert.strictEqual(error.reason._tag, "InvalidBlob");
        assert.include(error.message, message);
      }),
  );
});
