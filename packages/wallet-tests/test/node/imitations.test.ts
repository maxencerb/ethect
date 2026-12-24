/** `TestWallet` does what the real wallets do, for each profile it has. */
import { NodeServices } from "@effect/platform-node";
import { layer } from "@effect/vitest";
import { imitations } from "../../src/node/imitations.ts";
import { scenarios } from "../../src/suite/scenarios.ts";
import { names, same } from "./suite.ts";

for (const wallet of Object.values(imitations))
  layer(NodeServices.layer, { concurrent: true, excludeTestServices: true })(wallet.name, (it) => {
    for (const name of names)
      it.effect(scenarios[name].title, (context) => same(context, wallet, name), 60_000);
  });
