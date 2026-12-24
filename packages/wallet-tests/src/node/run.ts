/** Runs a scenario in Node, on a wallet that is a provider and no browser: its facts. */
import { Transport, Wallets } from "@ethect/core";
import { Context, Effect, Layer, SubscriptionRef } from "effect";
import { KeyValueStore } from "effect/persistence";
import * as App from "../suite/app.ts";
import { accounts, ids, start } from "../suite/chains.ts";
import type { Facts } from "../suite/Scenario.ts";
import { type Name, scenarios } from "../suite/scenarios.ts";
import { reach, Setting } from "../suite/Setting.ts";
import { type Answer, User } from "../suite/User.ts";
import type { NodeWallet } from "./Wallet.ts";

const ID = "test.wallet";

/** Runs a scenario on fresh chains, on a fresh wallet. */
export const run = (wallet: NodeWallet, name: Name) =>
  Effect.gen(function* () {
    const { urls, contracts } = yield* start();
    const node = (place: keyof typeof ids) => ({ id: ids[place], url: urls[place] });
    const setting = {
      wallet: { id: ID, name: wallet.name },
      accounts,
      home: node("home"),
      other: node("other"),
      stranger: node("stranger"),
      ...contracts,
    };
    const nodes = yield* Effect.forEach([setting.home, setting.other, setting.stranger], (one) =>
      Effect.map(
        Layer.build(reach(one)),
        (context) => [one.id, Context.get(context, Transport.Transport)] as const,
      ),
    );

    const said = yield* SubscriptionRef.make<Answer | "nothing">("nothing");
    const { provider, picks } = yield* wallet.make({
      nodes: new Map(nodes),
      // A wallet starts on Ethereum, wherever the app is.
      knows: [ids.other, ids.home],
      approves: () => SubscriptionRef.getUnsafe(said) === "yes",
    });
    // No scenario that locks the wallet runs here.
    const absent = Effect.die("A wallet in Node has no password");
    const services = Layer.mergeAll(
      Wallets.of([{ id: ID, name: wallet.name, provider: Effect.succeed(provider) }]),
      // The storage of the browser: it outlives a visit.
      Layer.succeedContext(yield* Layer.build(KeyValueStore.layerMemory)),
      Layer.succeed(Setting)(setting),
      Layer.succeed(User)({
        answers: (answer) =>
          Effect.acquireRelease(SubscriptionRef.set(said, answer), () =>
            SubscriptionRef.set(said, "nothing"),
          ),
        picks,
        locks: absent,
        unlocks: absent,
      }),
    );
    const page = Layer.provideMerge(App.layer, services);
    const facts = yield* Effect.forEach(scenarios[name].visits, (visit) =>
      Effect.provide(visit, page, { local: true }),
    );
    return Object.assign({}, ...facts) as Facts;
  });
