import { Effect, Stream } from "effect";
import { useEffect, useState } from "react";
import { WalletUi } from "@ethect/ui";
import { runtime } from "./runtime.ts";

const { WalletUi: Ui } = WalletUi;

type Service = (typeof Ui)["Service"];

/** Runs what a press does. */
export const run = (press: (ui: Service) => Effect.Effect<void, never, WalletUi.WalletUi>) => {
  runtime.runFork(Ui.use(press));
};

/** What a stream said last. */
export const useLatest = <A>(stream: Stream.Stream<A, never, WalletUi.WalletUi>, first: A): A => {
  const [latest, setLatest] = useState(first);
  useEffect(() => {
    const following = stream.pipe(Stream.runForEach((next) => Effect.sync(() => setLatest(next))));
    const fiber = runtime.runFork(following);
    return () => fiber.interruptUnsafe();
  }, [stream]);
  return latest;
};

export const codes = Stream.unwrap(Ui.useSync((ui) => ui.code));
