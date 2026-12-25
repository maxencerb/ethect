/**
 * The blobs a beacon node keeps, over its HTTP API.
 *
 * ```text
 * GET /eth/v1/beacon/genesis                             ┐ together, the first time, and then
 * GET /eth/v1/config/spec                                ┘ kept: when a slot is, and how long
 * GET /eth/v1/beacon/blobs/{slot}?versioned_hashes={hash}  one for each blob
 * ```
 *
 * One blob is asked for at a time: an answer lists blobs in the order of the block, which may
 * have the same blob in another transaction, and does not say which is which. Each request is
 * answered in 30 seconds, or fails: a blob is 262 kB of hex. A redirect is not followed: the URL
 * may hold a key, and is for the node that was named.
 */
import { Duration, Effect, Exit, Layer, Redacted, Schema } from "effect";
import { askingInSpan, leadsTo, notFollowed } from "../internal/fetch.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/Transport.ts";
import { asked, attributesOf, named } from "../transport/url.ts";
import { SIZE } from "./data.ts";
import { BlobError } from "./errors.ts";
import { Source } from "./services.ts";

const Genesis = Schema.Struct({ data: Schema.Struct({ genesis_time: Schema.String }) });

// `SLOT_DURATION_MS` took the place of `SECONDS_PER_SLOT`: a node has either, or both
const Spec = Schema.Struct({
  data: Schema.Struct({
    SLOT_DURATION_MS: Schema.optionalKey(Schema.String),
    SECONDS_PER_SLOT: Schema.optionalKey(Schema.String),
  }),
});

const Blobs = Schema.Struct({ data: Schema.Array(Hex.schema) });

/** A path of the API on the URL of a node, whose own path and query may hold its key. */
const at = (url: Transport.Url, path: string, query: Readonly<Record<string, string>>) => {
  const { url: node, authorization } = asked(url);
  const to = new URL(node);
  to.pathname = `${to.pathname.replace(/\/+$/, "")}/eth/v1/${path}`;
  for (const [name, value] of Object.entries(query)) to.searchParams.set(name, value);
  return { to, headers: authorization === undefined ? {} : { authorization } };
};

export const beacon = (url: Transport.Url): Layer.Layer<Source> =>
  Layer.effect(Source)(
    Effect.gen(function* () {
      const ask = (yield* askingInSpan)(attributesOf(url));
      const unreachable = (why: string) =>
        new BlobError({
          reason: { _tag: "Unreachable" },
          message: `The beacon node ${named(url)} ${why}`,
        });

      const get = Effect.fnUntraced(
        function* <A>(
          path: string,
          schema: Schema.Decoder<A>,
          query: Readonly<Record<string, string>> = {},
        ) {
          const { to, headers } = yield* Effect.try({
            try: () => at(url, path, query),
            catch: () => unreachable("has no URL that can be asked"),
          });
          const { status, elsewhere, body } = yield* Effect.mapError(
            ask(to, { headers, redirect: "manual" }, async (response) => ({
              status: response.status,
              elsewhere: leadsTo(response.status, response.headers.get("location"), to),
              body: await response.text(),
            })),
            () => unreachable("did not answer"),
          );
          if (elsewhere !== undefined) {
            return yield* unreachable(notFollowed(elsewhere, Redacted.isRedacted(url)));
          }
          if (status !== 200) {
            const { message } = unreachable(`answered ${path} with HTTP status ${status}`);
            // the slot is not there: missed, or older than what the node keeps
            const isAbsent = status === 404 && path.startsWith("beacon/blobs/");
            return yield* new BlobError({
              reason: { _tag: isAbsent ? "NotFound" : "Unreachable" },
              message,
            });
          }
          return yield* Effect.mapError(
            Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(body),
            () => unreachable(`gave no answer to ${path} that can be read`),
          );
        },
        Effect.timeoutOrElse({
          duration: "30 seconds",
          orElse: () => Effect.fail(unreachable("did not answer in 30 seconds")),
        }),
      );

      /**
       * When the chain began and how long a slot lasts, both in milliseconds. A failure is not
       * kept.
       */
      const clock = yield* Effect.all([get("beacon/genesis", Genesis), get("config/spec", Spec)], {
        concurrency: "unbounded",
      }).pipe(
        Effect.flatMap(([genesis, spec]) => {
          const { SLOT_DURATION_MS, SECONDS_PER_SLOT } = spec.data;
          const start = Number(genesis.data.genesis_time) * 1000;
          const slot = Number(SLOT_DURATION_MS ?? Number(SECONDS_PER_SLOT) * 1000);
          return start >= 0 && slot > 0
            ? Effect.succeed({ start, slot })
            : Effect.fail(unreachable("does not say how long a slot lasts"));
        }),
        Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero)),
      );

      return {
        blobs: Effect.fnUntraced(function* ({ blockTimestamp, hashes, transaction }) {
          const { start, slot } = yield* clock;
          const number = (Number(blockTimestamp) * 1000 - start) / slot;
          if (!Number.isInteger(number) || number < 0) {
            return yield* new BlobError({
              reason: { _tag: "NotFound" },
              message: `The beacon node ${named(url)} is of another chain: no slot of its own is at the time of the block of ${transaction}`,
            });
          }
          return yield* Effect.forEach(
            hashes,
            (hash) =>
              Effect.flatMap(
                get(`beacon/blobs/${number}`, Blobs, { versioned_hashes: hash }),
                ({ data: [blob, ...more] }) => {
                  // the same one twice: two transactions of the block carry it
                  if (more.some((other) => other !== blob)) {
                    return Effect.fail(
                      unreachable(`gave ${1 + more.length} blobs that differ for the name ${hash}`),
                    );
                  }
                  return blob !== undefined && blob.length === 2 + 2 * SIZE
                    ? Effect.succeed(blob)
                    : Effect.fail(
                        new BlobError({
                          reason: { _tag: "NotFound" },
                          message: `The beacon node ${named(url)} does not have the blob ${hash}: a node keeps blobs for 18 days, and most keep a part of each`,
                        }),
                      );
                },
              ),
            { concurrency: "unbounded" },
          );
        }),
      };
    }),
  );
