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
 *
 * `Wallets.more` loads the rest of each of them, all at once. One that cannot be reached stops no
 * other: it fails once they are done, and what they loaded is in the list.
 */
export const all = <
  const Sources extends ReadonlyArray<
    // Whatever a source needs or fails with is in the type of the list it is part of.
    Layer.Layer<Wallets, any, any>
  >,
>(
  sources: Sources,
): Layer.Layer<Wallets, Layer.Error<Sources[number]>, Layer.Services<Sources[number]>> =>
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
      const rest = built.flatMap(({ more }) => (more === undefined ? [] : [more]));
      return {
        get,
        changes: Stream.fromEffect(get).pipe(
          Stream.concat(Stream.mapEffect(again, () => get)),
          Stream.changesWith(unchanged),
        ),
        ...(rest.length > 0 && {
          more: Effect.forEach(rest, Effect.result, { concurrency: "unbounded" }).pipe(
            Effect.flatMap(Effect.forEach(Effect.fromResult, { discard: true })),
          ),
        }),
      };
    }),
  );

/**
 * The wallets of a source, each as `change` gives it: with another name, marked as the host of
 * the page or not, with a `disconnect` of its own.
 */
export const map =
  (change: (wallet: Wallet) => Wallet) =>
  <E, R>(source: Layer.Layer<Wallets, E, R>): Layer.Layer<Wallets, E, R> =>
    Layer.effect(Wallets)(
      Effect.gen(function* () {
        const { get, changes, more } = Context.get(yield* Layer.build(source), Wallets);
        // A wallet that did not change is the same object still: the list is then the same one.
        const changed = new WeakMap<Wallet, Wallet>();
        const all = (wallets: ReadonlyArray<Wallet>) =>
          wallets.map((wallet) => {
            const known = changed.get(wallet) ?? change(wallet);
            changed.set(wallet, known);
            return known;
          });
        return {
          get: Effect.map(get, all),
          changes: Stream.map(changes, all),
          ...(more !== undefined && { more }),
        };
      }),
    );
