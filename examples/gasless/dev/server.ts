import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { Amount } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Api } from "../src/server/api.ts";
import { Gas } from "../src/server/gas.ts";
import { Store } from "../src/server/Store.ts";
import { service } from "./service.ts";

type Limits = Pick<Gas["Service"], "perDay" | "most" | "inAll">;
const usual = { most: Amount.ether / 50n, inAll: Amount.ether / 2n };

/** The server of the app and its gas service, over the local chain. It keeps nothing. Gives its URL. */
export const server = ({
  isFinal = false,
  ...limits
}: Pick<Limits, "perDay"> & Partial<Limits> & { readonly isFinal?: boolean }) =>
  Effect.gen(function* () {
    const http = createServer();
    const url = yield* service({ isFinal });
    yield* Layer.build(
      HttpRouter.serve(Api, { disableLogger: true, disableListenLog: true }).pipe(
        Layer.provide(
          Layer.succeed(Gas)({ url, policy: {}, chainId: anvil.id, ...usual, ...limits }),
        ),
        Layer.provide(Store.layer(":memory:")),
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(NodeHttpServer.layer(() => http, { port: 0, host: "127.0.0.1" })),
      ),
    );
    return `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  });
