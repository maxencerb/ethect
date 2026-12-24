import { Effect, Layer, Predicate, type Scope } from "effect";
import { quoted } from "../internal/quoted.ts";
import * as Hex from "../primitives/Hex.ts";
import { bytesOf } from "./data.ts";
import { BlobError } from "./errors.ts";
import { Kzg, type KzgLibrary } from "./services.ts";
import { CELLS, countOf, POINT, Sidecar } from "./sidecar.ts";

const failed = (message: string) => new BlobError({ reason: { _tag: "Kzg" }, message });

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

/**
 * A library that answers with a promise is no `KzgLibrary`, and a program without types may give
 * one.
 */
const later = (name: string, given: unknown): string | undefined =>
  Predicate.isPromiseLike(given)
    ? `${name} is a promise, and Blob.kzg takes a library that answers at once: wrap this one as a Blob.Kzg of your own`
    : undefined;

/** Why this is no point of the curve, which a commitment and a proof are, or `undefined`. */
const wrong = (name: string, point: unknown): string | undefined => {
  if (point instanceof Uint8Array) {
    return point.length === POINT
      ? undefined
      : `${name} has ${point.length} bytes, and nodes take ${POINT}`;
  }
  return later(name, point) ?? `${name} is no Uint8Array. Hex.toBytes reads hex`;
};

/** Why these are not the proofs of a blob. */
const unproven = (proofs: unknown): string | undefined => {
  if (!Array.isArray(proofs)) {
    return later("what it gave for proofs", proofs) ?? "it gave no list of proofs";
  }
  return proofs.length === CELLS
    ? proofs.map((proof, cell) => wrong(`proofs[${cell}]`, proof)).find(Predicate.isNotUndefined)
    : `it gave ${proofs.length} proofs, and nodes take the ${CELLS} cell proofs of a blob (EIP-7594)`;
};

/** The commitment to a blob, from the library of the program. */
export const commitmentOf = Effect.fnUntraced(function* (blob: Uint8Array) {
  const library = yield* Kzg;
  const commitment = yield* library.commitment(blob);
  const problem = wrong("the commitment", commitment);
  if (problem !== undefined) return yield* failed(`The KZG library failed: ${problem}`);
  // a blob takes a library up to seconds: what else runs has its turn between two steps
  yield* Effect.yieldNow;
  return commitment;
});

/** The commitment and the proofs of one blob, in the form nodes take. */
const proven = Effect.fnUntraced(function* (blob: Hex.Hex, index: number) {
  const bytes = yield* Effect.fromResult(bytesOf(blob, index));
  const commitment = yield* commitmentOf(bytes);
  const library = yield* Kzg;
  const proofs = yield* library.proofs(bytes);
  const problem = unproven(proofs);
  if (problem !== undefined) return yield* failed(`The KZG library failed: ${problem}`);
  yield* Effect.yieldNow;
  return { commitment: Hex.fromBytes(commitment), proofs: proofs.map(Hex.fromBytes) };
});

export const sidecar: (blobs: ReadonlyArray<Hex.Hex>) => Effect.Effect<Sidecar, BlobError, Kzg> =
  Effect.fnUntraced(function* (blobs) {
    const problem = countOf(blobs);
    if (problem !== undefined) {
      return yield* new BlobError({ reason: { _tag: "InvalidSidecar" }, message: problem });
    }
    const made = yield* Effect.forEach(blobs, proven);
    return new Sidecar({
      blobs,
      commitments: made.map(({ commitment }) => commitment),
      proofs: made.flatMap(({ proofs }) => proofs),
    });
  });
