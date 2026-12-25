/** What a test asks of a provider, and of an app. */
import { Context, Effect, Layer, Stream } from "effect";
import type * as Eip1193 from "@ethect/core/Eip1193";
import type { WalletConnect } from "../../src/index.ts";
import { Relay } from "../../src/relay.ts";
import { RelayError } from "../../src/relay/errors.ts";

/** What a request is rejected with. */
export interface Rejection {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

/** A request to a provider, as an effect that fails with what it is rejected with. */
export const requested = (
  provider: Eip1193.Provider,
  request: { readonly method: string; readonly params?: unknown },
): Effect.Effect<unknown, Rejection> =>
  Effect.tryPromise({ try: () => provider.request(request), catch: (error) => error as Rejection });

/** A relay in this process, new for each test. */
export const memory = Effect.map(Layer.build(Relay.memory), (context) =>
  Context.get(context, Relay.Relay),
);

/** One that a side loses, and finds again: `set(true)` is no network, for what that side sends. */
export const breaking = Effect.map(memory, (relay) => {
  let isAway = false;
  const flaky: Relay.Relay["Service"] = {
    ...relay,
    publish: (message) =>
      Effect.suspend(() =>
        isAway
          ? Effect.fail(new RelayError({ reason: { _tag: "Unreachable" }, message: "away" }))
          : relay.publish(message),
      ),
  };
  return { relay, flaky, set: (now: boolean) => Effect.sync(() => void (isAway = now)) };
});

/** Waits for the list of the sessions to be as a test wants it. */
export const until = (
  service: WalletConnect.WalletConnect["Service"],
  wanted: (sessions: ReadonlyArray<WalletConnect.Session>) => boolean,
) => service.changes.pipe(Stream.filter(wanted), Stream.runHead, Effect.orDie, Effect.asVoid);
