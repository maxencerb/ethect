import { Effect, Layer } from "effect";
import { Eip1193, Transport, Wallets } from "@ethect/core";

/** For development: a wallet whose keys are in the local node, which signs without asking. */
export const localKey = () =>
  Layer.unwrap(
    Effect.gen(function* () {
      const { request } = yield* Transport.Transport;
      const { provider } = yield* Eip1193.make((method, params) =>
        request(method === "eth_requestAccounts" ? "eth_accounts" : method, params as []).pipe(
          Effect.mapError((error) =>
            error._tag === "RpcError" ? error : { code: -32603, message: error.message },
          ),
        ),
      );
      return Wallets.of([{ id: "local", name: "Local key", provider: Effect.succeed(provider) }]);
    }),
  );
