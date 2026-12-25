/**
 * The recorded values of the fixtures are those a KZG library computes: here one in JavaScript.
 * They change with neither the source nor the day, so this runs at night. By day the recorded
 * library goes through the same `Blob.kzg` in `sidecar.test.ts`.
 */
import { trustedSetup } from "@paulmillr/trusted-setups/fast-peerdas.js";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { KZG } from "micro-eth-signer/kzg.js";
import { Blob, Hex } from "../../src/index.ts";
import { blobOf, first, sidecarOf } from "../fixtures/blobs.ts";
import { isNight } from "../harness/night.ts";

const bytes = (hex: string) => Result.getOrThrow(Hex.toBytesResult(hex));

const Kzg = Blob.kzg(
  Effect.sync(() => {
    const kzg = new KZG(trustedSetup);
    return {
      commitment: (blob: Uint8Array) => bytes(kzg.blobToKzgCommitment(Hex.fromBytes(blob))),
      proofs: (blob: Uint8Array) =>
        kzg.computeCellsAndProofs(Hex.fromBytes(blob))[1].map((proof) => bytes(proof)),
    };
  }),
);

describe("Blob.kzg over micro-eth-signer", () => {
  it.effect.runIf(isNight)(
    "gives the commitment and the proofs c-kzg gives",
    () =>
      Effect.gen(function* () {
        const sidecar = yield* Blob.sidecar([blobOf(first)]);
        assert.deepStrictEqual(sidecar, yield* sidecarOf(first));
      }).pipe(Effect.provide(Kzg)),
    // seconds on a machine that does nothing else
    60_000,
  );
});
