import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { start } from "./start.ts";

start.pipe(
  Effect.tap(({ page, node }) =>
    Console.log(`\n  The app    ${page}\n  The chain  ${node}\n\n  Ctrl-C stops both.\n`),
  ),
  Effect.andThen(Effect.never),
  Effect.scoped,
  Effect.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer)),
  NodeRuntime.runMain,
);
