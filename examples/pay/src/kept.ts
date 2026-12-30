import { Data, Effect, Equal, Option, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Tx } from "@ethect/core";
import { Payment } from "./usdc.ts";

/** A payment that the wallet was asked for. `pending` is its answer: without it, nobody knows. */
const Kept = Schema.Struct({ payment: Payment, pending: Schema.optionalKey(Tx.Pending) });
type Kept = typeof Kept.Type;

const KEY = "payment";
const Store = Effect.map(KeyValueStore.KeyValueStore, KeyValueStore.toSchemaStore(Kept));

/** Nothing can be kept, or another payment is. The wallet is not asked. */
export class NotKept extends Data.TaggedError("NotKept")<{ readonly message: string }> {}

/** What the last visit left, or another tab. Fails when it is there and cannot be read. */
export const left = Effect.flatMap(Store, (store) => store.get(KEY));

/** Keeps a payment before the wallet is asked, so that a reload does not forget it. */
export const keep = (payment: Payment) =>
  Effect.gen(function* () {
    const store = yield* Store;
    if (Option.isSome(yield* store.get(KEY))) {
      return yield* new NotKept({
        message: "Another payment is not over. Load this page again to see where it is",
      });
    }
    yield* store.set(KEY, { payment });
  }).pipe(
    Effect.catchTag(["KeyValueStoreError", "SchemaError"], () =>
      Effect.fail(
        new NotKept({
          message:
            "Your browser cannot keep this payment, so a reload would lose it. Nothing was paid",
        }),
      ),
    ),
  );

/** Adds what the wallet answered. It is sent: when there is no room, the payment stays without. */
export const answered = (kept: Required<Kept>) =>
  Effect.flatMap(Store, (store) => Effect.ignore(store.set(KEY, kept)));

/** Forgets a payment that is over, and none that another tab has begun since. */
export const forget = (kept: Kept) =>
  Effect.gen(function* () {
    const store = yield* Store;
    if (Equal.equals(yield* store.get(KEY), Option.some(kept))) yield* store.remove(KEY);
  }).pipe(Effect.ignore);

/** Forgets whatever is kept: the person has looked in their wallet. */
export const clear = Effect.flatMap(Store, (store) => Effect.ignore(store.remove(KEY)));
