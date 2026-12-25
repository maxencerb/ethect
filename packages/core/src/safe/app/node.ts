/** The node of the page around, over `rpcCall`: what it answers is what Safe{Wallet} sees. */
import { Effect } from "effect";
import { TransportError } from "../../errors/TransportError.ts";
import type { Transport } from "../../transport/service.ts";
import { SafeApp } from "./service.ts";

export const node = Effect.map(SafeApp, (app): Transport["Service"] => ({
  request: (method, params) =>
    Effect.mapError(
      app.request("rpcCall", { call: method, params }),
      (cause) =>
        new TransportError({ reason: { _tag: "Unreachable" }, message: cause.message, cause }),
    ),
}));
