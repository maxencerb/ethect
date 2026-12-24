import { Effect, Stream } from "effect";
import { useMemo, useState } from "react";
import { Block, type Chain, Transport } from "@ethect/core";
import type { Services } from "./ethect.ts";
import { useRun } from "./hooks.ts";

/** What a read gave last, and whether the node answers now. */
export interface Live<A> {
  readonly value?: A;
  readonly offline: boolean;
}

/** Reads at each block of a chain. Give it the same effect until an input changes: `useMemo`. */
export function useLive<A, E>(
  read: Effect.Effect<A, E, Services | Transport.Transport>,
  chain: Chain.Chain,
): Live<A> {
  const [live, setLive] = useState<Live<A> & { readonly of?: unknown }>({ offline: false });
  useRun(
    useMemo(() => {
      const offline = Effect.sync(() => setLive((last) => ({ ...last, offline: true })));
      return Block.watch.pipe(
        // A page that slept finds every block it missed: the last one is enough.
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.mapEffect(() => read),
        Stream.runForEach((value) =>
          Effect.sync(() => setLive({ value, of: read, offline: false })),
        ),
        Transport.on(chain),
        Effect.catch(() => Effect.andThen(offline, Effect.sleep("2 seconds"))),
        Effect.forever,
      );
    }, [read, chain]),
  );
  // What another read gave, for another account, is not this one's.
  return live.of === read ? live : { offline: live.offline };
}
