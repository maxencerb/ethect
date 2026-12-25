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
  /** Whether it knows the project id of a new socket. */
  readonly knows: (now: boolean) => Effect.Effect<void>;
}

/** The sockets of the page go where `to` says, until the scope closes. */
export const sockets = (to: (url: string) => string): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const Platform = globalThis.WebSocket;
      // not the one of Node: it says its events with the global `Event`, and a page has another
      const Local = class extends NodeWS.WebSocket {
        constructor(url: string | URL) {
          super(to(String(url)));
        }
      };
      globalThis.WebSocket = Local as unknown as typeof WebSocket;
      return Platform;
    }),
    (Platform) => Effect.sync(() => void (globalThis.WebSocket = Platform)),
  ).pipe(Effect.asVoid);

/** Puts it in the place of Reown's until the scope closes. */
export const reown: Effect.Effect<Reown, never, Scope.Scope> = Effect.gen(function* () {
  let isThere = true;
  let isKnown = true;
  const mine = yield* serve({ url: REOWN, allow: () => Effect.sync(() => isKnown) });
  yield* sockets((url) => {
    const to = url.replace(REOWN, mine);
    if (!to.startsWith(mine)) throw new Error("A test reaches this machine only");
    // nobody listens on the port 9
    return isThere ? to : "ws://127.0.0.1:9";
  });
  return {
    reachable: (now) => Effect.sync(() => void (isThere = now)),
    knows: (now) => Effect.sync(() => void (isKnown = now)),
  };
});
