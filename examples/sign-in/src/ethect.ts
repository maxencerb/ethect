import { Effect, Fiber, Layer, ManagedRuntime, Stream } from "effect";
import { useEffect, useState } from "react";
import { Connection, Signing, Wallets } from "@ethect/core";

// The app, read from the bottom up. It reads no chain: it needs no node.
const App = Signing.connected().pipe(
  // 3. signs with the connected wallet
  Layer.provideMerge(
    Connection.layer({ initial: Connection.fromCookie(document.cookie) }), // 2. the wallet of the last visit
  ),
  Layer.provideMerge(Wallets.browser), // 1. which wallets are installed
);
export type Services = Layer.Success<typeof App>;

const runtime = ManagedRuntime.make(App);

/** Runs an effect that handles its failures: from a click, or for the life of the page. */
export const run = <A>(effect: Effect.Effect<A, never, Services>) => runtime.runFork(effect);

/** The latest value of a stream, as React state. Give it the same stream each time. */
function useStream<A>(stream: Stream.Stream<A, never, Services>, initial: A): A {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    const fiber = run(Stream.runForEach(stream, (next) => Effect.sync(() => setValue(next))));
    return () => void run(Fiber.interrupt(fiber));
  }, [stream]);
  return value;
}

export const useWallets = () => useStream(Wallets.changes, []);
export const useConnection = () =>
  useStream<Connection.State>(Connection.changes, Connection.fromCookie(document.cookie));

// The connection is kept in a cookie. The wallet of the last visit is asked again, with no prompt.
run(
  Stream.runForEach(Connection.changes, (state) =>
    Effect.sync(() => {
      document.cookie = Connection.toCookie(state);
    }),
  ),
);
run(Effect.ignore(Connection.reconnect));
