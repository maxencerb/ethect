/**
 * Reown's relay on this machine, for the pages of the docs, which name no other: the server of this
 * package under the address of Reown's, and a `WebSocket` that goes to it. Nothing leaves the machine.
 */
import { NodeWS } from "@effect/platform-node";
import { Effect, type Scope } from "effect";
import { serve } from "./ownRelay.ts";

const REOWN = "wss://relay.walletconnect.org";

export interface Reown {
  /** Whether a new socket finds the relay. Those that are open stay. */
  readonly reachable: (now: boolean) => Effect.Effect<void>;
}

/** Puts it in the place of Reown's until the scope closes. */
export const reown: Effect.Effect<Reown, never, Scope.Scope> = Effect.gen(function* () {
  const mine = yield* serve({ url: REOWN });
  let isThere = true;
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const Platform = globalThis.WebSocket;
      // not the one of Node: it says its events with the global `Event`, and a page has another
      const Local = class extends NodeWS.WebSocket {
        constructor(url: string | URL) {
          const to = String(url).replace(REOWN, mine);
          if (!to.startsWith(mine)) throw new Error("A test reaches this machine only");
          // nobody listens on the port 9
          super(isThere ? to : "ws://127.0.0.1:9");
        }
      };
      globalThis.WebSocket = Local as unknown as typeof WebSocket;
      return Platform;
    }),
    (Platform) => Effect.sync(() => void (globalThis.WebSocket = Platform)),
  );
  return { reachable: (now) => Effect.sync(() => void (isThere = now)) };
});
