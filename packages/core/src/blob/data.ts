/**
 * Bytes as blobs, and back. A blob is 4096 numbers of 32 bytes, each below the order of the
 * BLS12-381 curve, so a byte is left at zero in front of each and 31 hold data:
 *
 * ```text
 * 00 <31 bytes>  00 <31 bytes>  …  00 <the last bytes> 80 00 00 00 …
 * ```
 *
 * The `80` says where the data ends. It is how viem writes them.
 */
import { Result } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import * as Hex from "../primitives/Hex.ts";
import { BlobError } from "./errors.ts";

/** The bytes of a blob: 4096 numbers of 32. */
export const SIZE = 131_072;
/** The gas of a blob: one unit for each byte. */
export const GAS = 131_072n;
const FIELD = 32;
/** The bytes of data a number holds. */
const HELD = FIELD - 1;
/** The bytes of data a blob holds. */
const ROOM = (SIZE / FIELD) * HELD;
/** What follows the last byte of data. */
const END = 0x80;

export const fromBytes = (bytes: Uint8Array): ReadonlyArray<Hex.Hex> => {
  const data = Bytes.concat([bytes, Uint8Array.of(END)]);
  const blobs: Array<Hex.Hex> = [];
  for (let start = 0; start < data.length; start += ROOM) {
    const blob = new Uint8Array(SIZE);
    const held = data.subarray(start, start + ROOM);
    for (let at = 0, field = 0; at < held.length; at += HELD, field += FIELD) {
      blob.set(held.subarray(at, at + HELD), field + 1);
    }
    blobs.push(Hex.fromBytes(blob));
  }
  return blobs;
};

const invalid = (message: string) =>
  Result.fail(new BlobError({ reason: { _tag: "InvalidBlob" }, message }));

/** Why a part of a list is not what it is to be: the one place that says a size. */
export const unsized = (name: string, index: number, size: number): string =>
  `${name}[${index}] is not ${size} bytes of hex`;

/** The bytes of a blob, by its place in the list it was given in. */
export const bytesOf = (blob: Hex.Hex, index: number): Result.Result<Uint8Array, BlobError> => {
  const bytes = Bytes.sized(blob, SIZE);
  return bytes === undefined
    ? invalid(`${unsized("blobs", index, SIZE)}: Blob.fromBytes makes blobs of bytes`)
    : Result.succeed(bytes);
};

export const toBytes = (blobs: ReadonlyArray<Hex.Hex>): Result.Result<Uint8Array, BlobError> => {
  const data = new Uint8Array(blobs.length * ROOM);
  let to = 0;
  for (const [index, hex] of blobs.entries()) {
    const read = bytesOf(hex, index);
    if (Result.isFailure(read)) return Result.fail(read.failure);
    const blob = read.success;
    for (let field = 0; field < SIZE; field += FIELD, to += HELD) {
      if (blob[field] !== 0) {
        return invalid(`blobs[${index}] holds data where Blob.fromBytes leaves a zero`);
      }
      data.set(blob.subarray(field + 1, field + FIELD), to);
    }
  }
  const end = data.findLastIndex((byte) => byte !== 0);
  // in the last blob, which is full of zeros after it
  return data[end] === END && end >= data.length - ROOM
    ? Result.succeed(data.subarray(0, end))
    : invalid("The last blob does not say where the data ends, as Blob.fromBytes does");
};
