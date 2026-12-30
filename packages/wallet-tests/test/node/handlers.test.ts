/** The code MetaMask and Rainbow publish does what their extensions do, and ethect reads it. */
import { NodeServices } from "@effect/platform-node";
import { layer } from "@effect/vitest";
import { Context, Layer } from "effect";
import { type Handlers, load } from "../../src/node/handlers.ts";
import { metamask } from "../../src/node/metamask.ts";
import { rainbow } from "../../src/node/rainbow.ts";
import { scenarios } from "../../src/suite/scenarios.ts";
import { names, same } from "./suite.ts";

class Installed extends Context.Service<Installed, Handlers>()(
  "@ethect/wallet-tests/test/node/Installed",
) {}

layer(Layer.provideMerge(Layer.effect(Installed)(load), NodeServices.layer), {
  concurrent: true,
  excludeTestServices: true,
  // Installs the packages, the first time.
  timeout: "3 minutes",
})("the code of the wallets", (it) => {
  for (const [wallet, make] of Object.entries({ MetaMask: metamask, Rainbow: rainbow }))
    for (const name of names)
      it.effect(
        `${wallet}: ${scenarios[name].title}`,
        (context) => Installed.use((code) => same(context, make(code), name)),
        60_000,
      );
});
