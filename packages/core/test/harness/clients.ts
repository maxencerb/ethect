import { NodeHttpClient } from "@effect/platform-node";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";

/**
 * The HTTP clients a program may give: the `fetch` of the platform, which is told what to do with a
 * redirect, and the two of Node, which give one as it came.
 */
export const clients = [
  ["fetch", FetchHttpClient.layer],
  ["undici", NodeHttpClient.layerUndici],
  ["node:http", NodeHttpClient.layerNodeHttp],
] as const;

/** Waits for what a server of this machine sees, on the real clock. */
export const until = (condition: () => boolean) =>
  Effect.gen(function* () {
    while (!condition()) yield* Effect.sleep(5);
  }).pipe(Effect.timeout("4 seconds"), Effect.orDie);
