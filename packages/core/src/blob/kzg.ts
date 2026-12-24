import { Effect, Layer, Predicate, type Scope } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import { quoted } from "../internal/quoted.ts";
import * as Hex from "../primitives/Hex.ts";
import type { KzgLibrary } from "./Blob.ts";
import { SIZE } from "./data.ts";
import { BlobError } from "./errors.ts";
import { Kzg } from "./services.ts";
import { CELLS, countOf, POINT, Sidecar } from "./sidecar.ts";

const failed = (message: string) => new BlobError({ reason: "Kzg", message });

/** What a library computes, with what it throws as a failure. */
const computed = <A>(compute: () => A): Effect.Effect<A, BlobError> =>
  Effect.try({
    try: compute,
    catch: (cause) =>
      failed(`The KZG library failed: ${quoted(Predicate.isError(cause) ? cause.message : cause)}`),
  });

export const kzg = <E, R>(
  load: Effect.Effect<KzgLibrary, E, R>,
): Layer.Layer<Kzg, E, Exclude<R, Scope.Scope>> =>
  Layer.effect(Kzg)(
    Effect.map(load, (library) => ({
      commitment: (blob) => computed(() => library.commitment(blob)),
      proofs: (blob) => computed(() => library.proofs(blob)),
    })),
  );

const isPoint = (bytes: Uint8Array) => bytes.length === POINT;

/** The commitment and the proofs of one blob, in the form nodes take. */
const proven = Effect.fnUntraced(function* (blob: Hex.Hex, index: number) {
  const bytes = Bytes.sized(blob, SIZE);
  if (bytes === undefined) {
    return yield* new BlobError({
      reason: "InvalidBlob",
      message: `blobs[${index}] is not ${SIZE} bytes of hex: Blob.fromBytes makes blobs of bytes`,
    });
  }
  const library = yield* Kzg;
  const commitment = yield* library.commitment(bytes);
  // a blob takes a library up to seconds: what else runs has its turn between two steps
  yield* Effect.yieldNow;
  const proofs = yield* library.proofs(bytes);
  yield* Effect.yieldNow;
  if (!isPoint(commitment) || proofs.length !== CELLS || !proofs.every(isPoint)) {
    return yield* failed(
      `The KZG library gave ${proofs.length} proofs for a blob: nodes take its ${CELLS} cell proofs (EIP-7594), each of ${POINT} bytes as the commitment is`,
    );
  }
  return { commitment: Hex.fromBytes(commitment), proofs: proofs.map(Hex.fromBytes) };
});

export const sidecar: (blobs: ReadonlyArray<Hex.Hex>) => Effect.Effect<Sidecar, BlobError, Kzg> =
  Effect.fnUntraced(function* (blobs) {
    const problem = countOf(blobs);
    if (problem !== undefined) {
      return yield* new BlobError({ reason: "InvalidSidecar", message: problem });
    }
    const made = yield* Effect.forEach(blobs, proven);
    return new Sidecar({
      blobs,
      commitments: made.map(({ commitment }) => commitment),
      proofs: made.flatMap(({ proofs }) => proofs),
    });
  });
