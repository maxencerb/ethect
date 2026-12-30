import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Blob, type Hash, type Hex } from "../../src/index.ts";
import { blobOf, first, library, Recorded, second, sidecarOf } from "../fixtures/blobs.ts";

const transaction = `0x${"7a".repeat(32)}` as Hash.Hash;

/** A beacon node on this machine, whose chain began at 0 with a slot each second. */
const serving = (blobs: Readonly<Record<string, Hex.Hex>>) =>
  Effect.acquireRelease(
    Effect.callback<ReturnType<typeof createServer>>((resume) => {
      const server = createServer((request, response) => {
        const { pathname, searchParams } = new URL(request.url!, "http://localhost");
        const data = pathname.endsWith("/genesis")
          ? { genesis_time: "0" }
          : pathname.endsWith("/spec")
            ? { SECONDS_PER_SLOT: "1" }
            : [blobs[searchParams.get("versioned_hashes")!]];
        response.setHeader("content-type", "application/json").end(JSON.stringify({ data }));
      });
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.sync(() => server.close()),
  ).pipe(
    Effect.map((server) =>
      Blob.beacon(`http://127.0.0.1:${(server.address() as AddressInfo).port}`).pipe(
        Layer.provide(FetchHttpClient.layer),
      ),
    ),
  );

const read = (hashes: ReadonlyArray<Hash.Hash>) =>
  Blob.Source.use((source) => source.blobs({ transaction, blockTimestamp: 12n, hashes }));

describe("Blob.checked", () => {
  it.effect("gives the blobs that have the names they were asked by", () =>
    Effect.gen(function* () {
      const [one, two] = (yield* sidecarOf(first, second)).versionedHashes as [
        Hash.Hash,
        Hash.Hash,
      ];
      const beacon = yield* serving({ [one]: blobOf(first), [two]: blobOf(second) });
      let proofs = 0;
      const counting = Blob.kzg(
        Effect.succeed({
          ...library,
          proofs: (blob: Uint8Array) => (proofs++, library.proofs(blob)),
        }),
      );
      const blobs = yield* read([two, one]).pipe(
        Effect.provide(Blob.checked(beacon).pipe(Layer.provide(counting))),
      );
      assert.deepStrictEqual(blobs, [blobOf(second), blobOf(first)]);
      // a name comes from the commitment alone: no proof is computed, which takes far longer
      assert.strictEqual(proofs, 0);
    }),
  );

  it.effect("knows a name in capitals", () =>
    Effect.gen(function* () {
      const [one] = (yield* sidecarOf(first)).versionedHashes as [Hash.Hash];
      const source = Layer.succeed(Blob.Source)({ blobs: () => Effect.succeed([blobOf(first)]) });
      const blobs = yield* read([`0x${one.slice(2).toUpperCase()}`]).pipe(
        Effect.provide(Blob.checked(source).pipe(Layer.provide(Recorded))),
      );
      assert.deepStrictEqual(blobs, [blobOf(first)]);
    }),
  );

  it.effect("fails on another blob, with both names", () =>
    Effect.gen(function* () {
      const [one, two] = (yield* sidecarOf(first, second)).versionedHashes as [
        Hash.Hash,
        Hash.Hash,
      ];
      const beacon = yield* serving({ [one]: blobOf(first), [two]: blobOf(first) });
      // the node is believed when nothing checks it
      assert.deepStrictEqual(yield* read([two]).pipe(Effect.provide(beacon)), [blobOf(first)]);
      const error = yield* read([one, two]).pipe(
        Effect.provide(Blob.checked(beacon).pipe(Layer.provide(Recorded))),
        Effect.flip,
      );
      assert.strictEqual(error.reason._tag, "InvalidBlob");
      assert.include(error.message, one);
      assert.include(error.message, two);
    }),
  );

  it.effect(
    "fails when the source gives more or fewer blobs than names, and passes on its failures",
    () =>
      Effect.gen(function* () {
        const [one] = (yield* sidecarOf(first)).versionedHashes as [Hash.Hash];
        const gone = new Blob.Error({ reason: { _tag: "NotFound" }, message: "gone" });
        const giving = (blobs: Effect.Effect<ReadonlyArray<Hex.Hex>, Blob.Error>) =>
          read([one]).pipe(
            Effect.provide(
              Blob.checked(Layer.succeed(Blob.Source)({ blobs: () => blobs })).pipe(
                Layer.provide(Recorded),
              ),
            ),
            Effect.flip,
          );
        const none = yield* giving(Effect.succeed([]));
        const more = yield* giving(Effect.succeed([blobOf(first), blobOf(first)]));
        for (const error of [none, more]) assert.strictEqual(error.reason._tag, "Unreachable");
        assert.strictEqual(more.message, "The source gave 2 blobs for 1 names");
        const short = yield* giving(Effect.succeed(["0x00"]));
        assert.strictEqual(short.reason._tag, "InvalidBlob");
        assert.strictEqual(yield* giving(Effect.fail(gone)), gone);
      }),
  );
});
