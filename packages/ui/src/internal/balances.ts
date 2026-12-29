/**
 * What the accounts have, read again and again for as long as somebody looks at it.
 *
 * ```text
 * followed        the last one known, then one read now, then one every 15 seconds
 * two who follow  one read for both
 * a hidden page   reads nothing. It reads at once when it is shown again
 * a failure       the last one known stays. With none known, it is said that it cannot be read
 * ```
 */
import { Effect, Option, Queue, RcMap, Schedule, Stream, SubscriptionRef } from "effect";
import type { Address } from "@ethect/core";
import type { Balance } from "./data.ts";

const EVERY = "15 seconds";

/** Whether the person sees the page, now and each time that changes. */
const isSeen: Stream.Stream<boolean> = Stream.callback<boolean>((queue) => {
  const page = globalThis.document as Document | undefined;
  const say = () => void Queue.offerUnsafe(queue, page?.visibilityState !== "hidden");
  return Effect.acquireRelease(
    Effect.sync(() => {
      say();
      page?.addEventListener("visibilitychange", say);
    }),
    () => Effect.sync(() => page?.removeEventListener("visibilitychange", say)),
  );
}).pipe(Stream.changes);

export const make = Effect.fnUntraced(function* (
  read: (address: Address.Address, chainId: number) => Effect.Effect<bigint, unknown>,
) {
  const known = new Map<string, Balance>();
  const balances = yield* RcMap.make({
    lookup: (key: string) =>
      Effect.gen(function* () {
        const [address, chain] = key.split("@") as [Address.Address, string];
        const chainId = Number(chain);
        const last = yield* SubscriptionRef.make(known.get(key));
        const again = Effect.option(read(address, chainId)).pipe(
          Effect.flatMap((wei) => {
            const before = known.get(key);
            if (Option.isNone(wei) && before !== undefined && before.wei !== null) {
              return Effect.void;
            }
            const balance: Balance = { address, chainId, wei: Option.getOrNull(wei) };
            known.set(key, balance);
            return SubscriptionRef.set(last, balance);
          }),
        );
        yield* isSeen.pipe(
          Stream.switchMap((seen) =>
            seen ? Stream.fromEffectSchedule(again, Schedule.spaced(EVERY)) : Stream.empty,
          ),
          Stream.runDrain,
          Effect.forkScoped,
        );
        return last;
      }),
  });
  return (address: Address.Address, chainId: number): Stream.Stream<Balance> =>
    Stream.unwrap(
      Effect.map(RcMap.get(balances, `${address}@${chainId}`), SubscriptionRef.changes),
    ).pipe(
      Stream.filter((balance) => balance !== undefined),
      Stream.changesWith((one, other) => one.wei === other.wei),
    );
});
