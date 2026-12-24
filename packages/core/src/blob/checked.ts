/** A source of blobs that is not believed: a blob has the name it was asked by, or it fails. */
import { Effect, Layer } from "effect";
import { bytesOf } from "./data.ts";
import { BlobError } from "./errors.ts";
import { commitmentOf } from "./kzg.ts";
import { Kzg, Source } from "./services.ts";
import { versionedHash } from "./sidecar.ts";

export const checked = <E, R>(source: Layer.Layer<Source, E, R>): Layer.Layer<Source, E, R | Kzg> =>
  Layer.effect(Source)(
    Effect.gen(function* () {
      const kzg = yield* Kzg;
      const from = yield* Source;
      return {
        blobs: Effect.fnUntraced(function* (wanted) {
          const { hashes } = wanted;
          const blobs = yield* from.blobs(wanted);
          if (blobs.length !== hashes.length) {
            return yield* new BlobError({
              reason: { _tag: "Unreachable" },
              message: `The source gave ${blobs.length} blobs for ${hashes.length} names`,
            });
          }
          for (const [index, blob] of blobs.entries()) {
            const bytes = yield* Effect.fromResult(bytesOf(blob, index));
            const name = versionedHash(
              yield* commitmentOf(bytes).pipe(Effect.provideService(Kzg, kzg)),
            );
            if (name !== hashes[index]!.toLowerCase()) {
              return yield* new BlobError({
                reason: { _tag: "InvalidBlob" },
                message: `The source gave another blob than the one that was asked for: ${name}, and not ${hashes[index]}`,
              });
            }
          }
          return blobs;
        }),
      };
    }),
  ).pipe(Layer.provide(source));
