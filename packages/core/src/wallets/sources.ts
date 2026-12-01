import { Array as Arr, Context, Effect, Equivalence, Layer, Stream } from "effect";
import { type Wallet, Wallets } from "./service.ts";

/** A fixed list: none on a server, a fake in a test, a wallet of your own. */
export const of = (wallets: ReadonlyArray<Wallet>): Layer.Layer<Wallets> =>
  Layer.succeed(Wallets)({ get: Effect.succeed(wallets), changes: Stream.make(wallets) });

/** The same wallets, in the same order. */
const unchanged = Arr.makeEquivalence(Equivalence.strictEqual<Wallet>());

/**
 * Several sources as one list: the lists one after the other, in the order the
 * sources are given. An id seen twice keeps the first.
 */
export const all = (...sources: ReadonlyArray<Layer.Layer<Wallets>>): Layer.Layer<Wallets> =>
  Layer.effect(Wallets)(
    Effect.gen(function* () {
      const built = yield* Effect.forEach(sources, (source) =>
        Effect.map(Layer.build(source), Context.get(Wallets)),
      );
      const get = Effect.forEach(built, (source) => source.get).pipe(
        Effect.map((lists) => Arr.dedupeWith(lists.flat(), (one, other) => one.id === other.id)),
      );
      // A source says that its list changed: the whole list is read again.
      const again = Stream.mergeAll(
        built.map((source) => source.changes),
        { concurrency: "unbounded" },
      );
      return {
        get,
        changes: Stream.fromEffect(get).pipe(
          Stream.concat(Stream.mapEffect(again, () => get)),
          Stream.changesWith(unchanged),
        ),
      };
    }),
  );
