import { Effect, Stream } from "effect";
import { Transport } from "../../src/index.ts";

/** What a node pushes under a subscription, one time it takes it after the other. */
export const pushed = (params: ReadonlyArray<unknown>) =>
  Stream.unwrap(
    Effect.map(Transport.Subscriptions, ({ opened }) =>
      Stream.switchMap(opened(params), ({ items }) => items),
    ),
  );
