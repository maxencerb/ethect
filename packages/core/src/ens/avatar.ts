/** The avatar of a name (ENSIP-12): its `avatar` text record, turned into a URL an image loads. */
import { Effect, Option } from "effect";
import type * as Transport from "../transport/service.ts";
import { image } from "./avatar/nft.ts";
import { locate } from "./avatar/uri.ts";
import type { EnsError } from "./errors.ts";
import { within } from "./http.ts";
import { text } from "./lookups.ts";
import type { Resolving } from "./resolving.ts";

/**
 * The avatar of a name. The record is read as any text record is, and fails as
 * one does. From there, a step that fails gives none: a record that is no URI,
 * a token that cannot be read, metadata that is not there.
 *
 * The URL is not asked for: whether an image is behind it is for the page that
 * loads it to find out.
 */
export const avatar =
  (ens: Resolving) =>
  (name: string): Effect.Effect<Option.Option<string>, EnsError | Transport.Error> =>
    Effect.flatMap(text(ens)(name, "avatar"), (record) =>
      Option.match(record, {
        onNone: () => Effect.succeedNone,
        onSome: (uri) =>
          /eip155:/i.test(uri)
            ? Effect.option(Effect.flatMap(within(ens.client), (http) => image(ens, http, uri)))
            : Effect.succeed(Option.map(locate(uri, ens.gateways), (located) => located.uri)),
      }),
    );
