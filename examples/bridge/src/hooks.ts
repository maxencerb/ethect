import { Effect, Fiber, Stream } from "effect";
import { useEffect, useMemo, useState } from "react";
import { Connection, Wallets } from "@ethect/core";
import { firstConnection, run, type Services } from "./ethect.ts";

/** Runs an effect while a component is there. Give it the same effect until an input changes. */
export function useRun(effect: Effect.Effect<void, never, Services>) {
  useEffect(() => {
    const fiber = run(effect);
    return () => void run(Fiber.interrupt(fiber));
  }, [effect]);
}

/** The latest value of a stream, as React state. Give it the same stream until an input changes. */
export function useStream<A>(stream: Stream.Stream<A, never, Services>, initial: A): A {
  const [value, setValue] = useState(initial);
  useRun(
    useMemo(() => Stream.runForEach(stream, (next) => Effect.sync(() => setValue(next))), [stream]),
  );
  return value;
}

/** The wallets of the browser, as they announce themselves. */
export const useWallets = () => useStream(Wallets.changes, []);
export const useConnection = () => useStream(Connection.changes, firstConnection);
