import { fileURLToPath } from "node:url";
import { Effect, ManagedRuntime, Schedule, Semaphore } from "effect";
import type { Plugin } from "vite";
import { Transport } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import * as Wallets from "../../devnet/src/wallets.ts";
import { ethereum, l2 } from "../src/chains.ts";
import { type Services, World } from "./world.ts";

const script = (file: string) => ({
  tag: "script",
  attrs: { type: "module", src: `/@fs${fileURLToPath(new URL(file, import.meta.url))}` },
  injectTo: "head-prepend" as const,
});

/**
 * `vp dev` with two chains: gives their nodes to the page, plays the sequencer and the proposer of
 * the L2, and puts two test wallets and a clock in the page. A build has none of it.
 */
export const chains = (): Plugin => {
  let isTest = false;
  let runtime: ManagedRuntime.ManagedRuntime<Services, unknown>;
  return {
    name: "chains",
    apply: (_, { command, isPreview, mode }) =>
      (command === "serve" && !isPreview) || mode === "test",
    config: async (_, { mode }) => {
      isTest = mode === "test"; // a test starts its own: see `test/app.ts`
      if (isTest) return;
      runtime = ManagedRuntime.make(World.layer);
      const { urls } = await runtime.runPromise(World);
      return {
        define: {
          "import.meta.env.VITE_ETHEREUM_RPC_URL": JSON.stringify(urls.ethereum),
          "import.meta.env.VITE_L2_RPC_URL": JSON.stringify(urls.l2),
        },
      };
    },
    configureServer: async (server) => {
      if (isTest) return;
      const world = await runtime.runPromise(World);
      const { rollup } = world;
      server.httpServer?.on("close", () => void runtime.dispose());
      server.middlewares.use(
        "/__wallets",
        (request, response) => void Wallets.handler(world)(request, response),
      );

      // The loop and the buttons take turns.
      const turns = Semaphore.makeUnsafe(1);
      const live = Effect.gen(function* () {
        for (const chain of [ethereum, l2]) {
          yield* Anvil.setIntervalMining(2).pipe(Transport.on(chain));
        }
        // A deposit is carried a few blocks later, and the L2 is claimed every ten minutes.
        const turn = Effect.andThen(rollup.derive(2n), rollup.settle);
        yield* turns
          .withPermits(1)(turn)
          .pipe(Effect.repeat(Schedule.spaced("2 seconds")), Effect.forkIn(runtime.scope));
        yield* turns
          .withPermits(1)(rollup.propose)
          .pipe(Effect.repeat(Schedule.spaced("10 minutes")), Effect.forkIn(runtime.scope));
      });
      await runtime.runPromise(live);

      let isPaused = false;
      const buttons: Record<string, Effect.Effect<unknown, unknown, Services>> = {
        hour: rollup.forward(3_600),
        day: rollup.forward(86_400),
        days: rollup.forward(5 * 86_400),
        refuse: rollup.refuse,
        pause: Effect.suspend(() => rollup.pause((isPaused = !isPaused))),
      };
      server.middlewares.use("/__chains", (request, response) => {
        const button = buttons[request.url!.slice(1)];
        if (button === undefined || request.method !== "POST") {
          response.statusCode = 404;
          return response.end();
        }
        runtime.runPromise(turns.withPermits(1)(button)).then(
          () => response.end(),
          (error: unknown) => {
            console.error(error);
            response.statusCode = 500;
            response.end();
          },
        );
      });
    },
    transformIndexHtml: () =>
      isTest
        ? [script("../../devnet/src/page.ts")]
        : [script("../../devnet/src/page.ts"), script("bar.ts")],
  };
};
