import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { RelayServer } from "@ethect/walletconnect/server";

/** The relay between the page and the phone, on a port of its own. Gives its address. */
export const relay = (options: RelayServer.Options) =>
  Effect.gen(function* () {
    const server = createServer();
    yield* Layer.build(
      HttpRouter.serve(RelayServer.layer(options), { disableListenLog: true }).pipe(
        Layer.provide(NodeHttpServer.layer(() => server, { port: 0, host: "127.0.0.1" })),
      ),
    );
    return `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
