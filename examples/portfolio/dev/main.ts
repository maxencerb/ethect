import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { people } from "./chains.ts";
import { start } from "./start.ts";

start.pipe(
  Effect.tap(({ page, settings }) =>
    Console.log(
      [
        "",
        `  The app    ${page}?of=${people.join(",")}`,
        ...settings.chains.map(({ id, url }) => `  Chain ${id}`.padEnd(13) + url),
        "",
        "  Ctrl-C stops everything.",
        "",
      ].join("\n"),
    ),
  ),
  Effect.andThen(Effect.never),
  Effect.scoped,
  Effect.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer)),
  NodeRuntime.runMain,
);
