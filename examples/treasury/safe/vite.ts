import type { AddressInfo } from "node:net";
import { Effect, Layer, ManagedRuntime, Scope } from "effect";
import { FetchHttpClient } from "effect/http";
import type { Plugin } from "vite";
import { Address, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import * as SafeWallet from "./SafeWallet.ts";

/** `TestSafe` puts every Safe at one address unless it is told another. */
const SOLO = Address.makeUnsafe("0x5afe000000000000000000000000000000005010");

const layerOf = (url: string) =>
  Transport.layer(anvil.pipe(Transport.http(url))).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * `vp dev` with two Safes on the chain of `devnet()`, which goes before it: one of three owners, two
 * of whom sign, and one of a single owner. Each has a page that plays Safe{Wallet} around the app.
 */
export const safes = (): Plugin => {
  const app = { name: "Pay a list", url: "" };
  let runtime: ManagedRuntime.ManagedRuntime<Transport.Transport, unknown> | undefined;
  let site = "";
  return {
    name: "safes",
    apply: "serve",
    config: async ({ define }, { mode }) => {
      if (mode === "test") return; // each test has Safes of its own
      runtime = ManagedRuntime.make(layerOf(JSON.parse(define!["import.meta.env.VITE_RPC_URL"])));
      const serving = Effect.gen(function* () {
        const [olivia, omar, oscar] = (yield* Eth.accounts()).slice(4);
        const three = [olivia!, omar!, oscar!];
        return yield* SafeWallet.serve({
          company: yield* SafeWallet.make({ app, owners: three, threshold: 2 }),
          solo: yield* SafeWallet.make({ app, address: SOLO, owners: [olivia!], threshold: 1 }),
        });
      });
      site = await runtime.runPromise(
        serving.pipe(Effect.provideService(Scope.Scope, runtime.scope)),
      );
      return {
        define: {
          "import.meta.env.VITE_SAFE_ORIGIN": JSON.stringify(site),
          "import.meta.env.VITE_SAFE_SERVICE": JSON.stringify(site),
        },
      };
    },
    configureServer: ({ httpServer, config }) => {
      if (runtime === undefined) return;
      httpServer?.once("listening", () => {
        app.url = `http://localhost:${(httpServer.address() as AddressInfo).port}/`;
        config.logger.info(`\n  In a Safe of three owners:  ${site}/company/`);
        config.logger.info(`  In a Safe of one owner:     ${site}/solo/\n`);
      });
      httpServer?.once("close", () => void runtime?.dispose());
    },
  };
};
