/**
 * The page of the app: ethect in a real browser, beside a real extension. Node tells it which
 * visit of which scenario to run, and gets its facts back.
 */
import { Connection, Wallets } from "@ethect/core";
import { Cause, Effect, Exit, Layer, Logger, References } from "effect";
import { KeyValueStore } from "effect/persistence";
import * as App from "../suite/app.ts";
import type { Facts } from "../suite/Scenario.ts";
import { type Name, scenarios } from "../suite/scenarios.ts";
import { type Data, Setting } from "../suite/Setting.ts";
import { type Answer, User } from "../suite/User.ts";

/** What the person at the wallet is asked to do, by the page. */
export type Gesture =
  | { readonly answer: Answer | "nothing" }
  | { readonly pick: 0 | 1 }
  | "lock"
  | "unlock";

/** How a visit ended, as text: an error does not travel from a page to Node as it is. */
export type Ended = { readonly facts: Facts } | { readonly failure: string };

declare global {
  interface Window {
    /** Given by Node: the person at the wallet. */
    readonly gesture: (gesture: Gesture) => Promise<void>;
    visit: (name: Name, index: number, setting: Data) => Promise<Ended>;
  }
}

const gesture = (asked: Gesture) => Effect.promise(() => window.gesture(asked));

const user = Layer.succeed(User)({
  answers: (answer) =>
    Effect.acquireRelease(gesture({ answer }), () => gesture({ answer: "nothing" })),
  picks: (account) => gesture({ pick: account }),
  locks: gesture("lock"),
  unlocks: gesture("unlock"),
});

// The Debug level: ethect logs there every request to the wallet, with its answer.
const logs = Layer.mergeAll(
  Logger.layer([Logger.consoleJson]),
  Layer.succeed(References.MinimumLogLevel)("Debug"),
);

window.visit = (name, index, setting) => {
  const services = App.layer.pipe(
    Layer.provideMerge(Wallets.browser),
    Layer.provideMerge(KeyValueStore.layerStorage(() => localStorage)),
    Layer.provideMerge(user),
    Layer.provideMerge(Layer.succeed(Setting)(setting)),
    Layer.provideMerge(logs),
  );
  // The state the page shows: a screenshot of a failure says where it was.
  const shown = Effect.map(Connection.get, (state) => {
    document.querySelector("pre")!.textContent = JSON.stringify(state, undefined, 2);
  });
  return Effect.runPromiseExit(
    scenarios[name].visits[index]!.pipe(Effect.ensuring(shown), Effect.provide(services)),
  ).then(
    Exit.match({
      onSuccess: (facts): Ended => ({ facts }),
      onFailure: (cause): Ended => ({ failure: Cause.pretty(cause) }),
    }),
  );
};
