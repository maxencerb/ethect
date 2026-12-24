/** The bytes a node takes of a transaction that carries blobs, apart and together again. */
import { Result } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import * as Rlp from "../crypto/Rlp.ts";
import * as Parse from "../crypto/transaction/parse.ts";
import { quoted } from "../internal/quoted.ts";
import * as Hex from "../primitives/Hex.ts";
import { BlobError } from "./errors.ts";
import { ENVELOPE, Sidecar, VERSION } from "./sidecar.ts";

const failed = (reason: BlobError["reason"], message: string) =>
  Result.fail(new BlobError({ reason, message }));

const bytesOf = (raw: Hex.Hex): Result.Result<Uint8Array, BlobError> => {
  const bytes = Bytes.whole(raw);
  if (bytes === undefined) {
    return failed({ _tag: "InvalidBytes" }, `Expected 0x-prefixed hex, got ${quoted(raw)}`);
  }
  return bytes[0] === ENVELOPE
    ? Result.succeed(bytes)
    : failed(
        { _tag: "InvalidBytes" },
        "The bytes are not of a transaction that carries blobs (0x03)",
      );
};

/** The names of the blobs a signed transaction carries, from its bytes. */
const hashesOf = (signed: Uint8Array) =>
  Result.flatMap(
    Result.mapError(
      Parse.parse(signed),
      ({ message }) => new BlobError({ reason: { _tag: "InvalidBytes" }, message }),
    ),
    ({ transaction, signature }) =>
      signature === undefined
        ? failed({ _tag: "InvalidBytes" }, "The transaction is not signed: no node takes it")
        : Result.succeed(transaction.blobVersionedHashes ?? []),
  );

const matching = (signed: Uint8Array, sidecar: Sidecar): Result.Result<Sidecar, BlobError> =>
  Result.flatMap(hashesOf(signed), (hashes) => {
    const { problem } = sidecar;
    if (problem !== undefined) return failed({ _tag: "InvalidSidecar" }, problem);
    return sidecar.isOf(hashes)
      ? Result.succeed(sidecar)
      : failed({ _tag: "InvalidSidecar" }, "The transaction is signed for other blobs than these");
  });

export const attach = (raw: Hex.Hex, sidecar: Sidecar): Result.Result<Hex.Hex, BlobError> =>
  Result.flatMap(bytesOf(raw), (signed) =>
    Result.flatMap(matching(signed, sidecar), () => sidecar.attach(signed)),
  );

const isBytes = (item: Rlp.Item): item is Uint8Array => item instanceof Uint8Array;

/**
 * The parts of a sidecar as hex. An item that is a list is no part of one, and `0x` has no size.
 */
const hexes = (item: Rlp.Item): ReadonlyArray<Hex.Hex> =>
  isBytes(item) ? [] : item.map((part) => (isBytes(part) ? Hex.fromBytes(part) : "0x"));

export const detach = (
  raw: Hex.Hex,
): Result.Result<{ readonly raw: Hex.Hex; readonly sidecar: Sidecar }, BlobError> =>
  Result.gen(function* () {
    const list = yield* Result.mapError(
      Rlp.decode((yield* bytesOf(raw)).subarray(1)),
      ({ message }) => new BlobError({ reason: { _tag: "InvalidBytes" }, message }),
    );
    const signed = Parse.alone(list);
    const [, version, blobs, commitments, proofs, ...rest] = isBytes(list) ? [] : list;
    if (signed === undefined) {
      return yield* failed(
        { _tag: "InvalidBytes" },
        "The transaction is alone: no blobs are beside it",
      );
    }
    if (version === undefined) {
      return yield* failed(
        { _tag: "InvalidBytes" },
        "The blobs are missing: nothing is beside the transaction",
      );
    }
    if (!isBytes(version)) {
      return yield* failed(
        { _tag: "InvalidBytes" },
        "The blobs have one proof each, the form nodes took before Osaka (EIP-7594): they take 128 now",
      );
    }
    if (version.length !== 1 || version[0] !== VERSION || proofs === undefined || rest.length > 0) {
      return yield* failed(
        { _tag: "InvalidBytes" },
        `What is beside the transaction is not of the form ${VERSION}, the only one that is read: ${quoted(Hex.fromBytes(version))}`,
      );
    }
    const sidecar = new Sidecar({
      blobs: hexes(blobs!),
      commitments: hexes(commitments!),
      proofs: hexes(proofs),
    });
    return { raw: Hex.fromBytes(signed), sidecar: yield* matching(signed, sidecar) };
  });
