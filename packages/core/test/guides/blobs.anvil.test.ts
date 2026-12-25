import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import type { Address, Blob, Call, Hash, Signer, Transport, Tx } from "../../src/index.ts";
import { OfAnvil } from "../blob/kit.ts";
import { bytesOf, first, Recorded } from "../fixtures/blobs.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";
import { Alice, bob } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

// The files of `guides/blobs`, taken from the page. The proofs are those a library gave once, and the
// node that has the blobs is the anvil.

interface Guide {
  readonly post: (
    inbox: Address.Address,
    data: Uint8Array,
  ) => Effect.Effect<
    Hash.Hash,
    Tx.Failure<never> | Blob.Error,
    Blob.Kzg | Signer.Signer | Signer.Sender | Call.Reader | Transport.Transport
  >;
  readonly read: (
    hash: Hash.Hash,
  ) => Effect.Effect<Uint8Array, unknown, Blob.Source | Transport.Transport>;
}

anvil("guides/blobs", (it) => {
  it.effect("what is posted is read back from its hash", () =>
    Effect.gen(function* () {
      const { post, read } = yield* programs<Guide>("guides/blobs", ["post.ts", "read.ts"]);
      const hash = yield* post(bob.address, bytesOf(first.text));
      assert.deepStrictEqual(yield* read(hash), bytesOf(first.text));
    }).pipe(Effect.provide(Layer.mergeAll(Alice, Recorded, OfAnvil)), quickly),
  );
});
