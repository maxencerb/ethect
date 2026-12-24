import { Effect, Schema } from "effect";
import { Block, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { AnvilNode } from "@ethect/core/testing";
import { createServer } from "vite-plus";
import { Local } from "../src/config.ts";
import { deployAll } from "./chain.ts";

/**
 * Starts a chain with the contracts of the app, then the app over it, until the scope closes.
 * Gives where the page is, and where the node is.
 */
export const start = Effect.gen(function* () {
  // A block every two seconds, and one at once for each transaction.
  const node = yield* AnvilNode.make({ args: ["--block-time", "2", "--mixed-mining"] });
  const deployment = yield* Eth.accounts().pipe(
    Effect.flatMap((accounts) => deployAll(accounts.slice(0, 2))),
    Effect.provide(Transport.layer(anvil.pipe(Transport.http(node.httpUrl)))),
    Effect.provideService(Block.Interval, "50 millis"),
  );
  const local = yield* Schema.encodeEffect(Local)({ url: node.httpUrl, deployment });
  const server = yield* Effect.acquireRelease(
    Effect.promise(() =>
      createServer({
        root: new URL("..", import.meta.url).pathname,
        define: { "import.meta.env.VITE_LOCAL": JSON.stringify(local) },
      }),
    ),
    (server) => Effect.promise(() => server.close()),
  );
  yield* Effect.promise(() => server.listen());
  return { page: server.resolvedUrls!.local[0]!, node: node.httpUrl };
});
