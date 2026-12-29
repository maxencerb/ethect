import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Stream, SubscriptionRef } from "effect";
import { Wallets } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import { extension, page } from "./page.ts";

const wallet = (id: string, name = id): Wallets.Wallet => ({
  id,
  name,
  provider: Effect.succeed(MockProvider.make([])),
});
const metamask = wallet("io.metamask");
const rabby = wallet("io.rabby");
const ledger = wallet("com.ledger");

const ids = (wallets: ReadonlyArray<Wallets.Wallet>) => wallets.map((wallet) => wallet.id);

/** A source of your own: a list that a test changes. */
const changing = (initial: ReadonlyArray<Wallets.Wallet>) =>
  Effect.map(SubscriptionRef.make(initial), (list) => ({
    set: (wallets: ReadonlyArray<Wallets.Wallet>) => SubscriptionRef.set(list, wallets),
    layer: Layer.succeed(Wallets.Wallets)({
      get: SubscriptionRef.get(list),
      changes: SubscriptionRef.changes(list),
    }),
  }));

/** A source that has the rest of its list once somebody asks for it, and `load` went well. */
const growing = (
  first: ReadonlyArray<Wallets.Wallet>,
  rest: ReadonlyArray<Wallets.Wallet>,
  load: Effect.Effect<void, Wallets.Error> = Effect.void,
) =>
  Effect.map(SubscriptionRef.make(first), (list) =>
    Layer.succeed(Wallets.Wallets)({
      get: SubscriptionRef.get(list),
      changes: SubscriptionRef.changes(list),
      more: Effect.andThen(load, SubscriptionRef.set(list, [...first, ...rest])),
    }),
  );

const turn = Effect.yieldNow.pipe(Effect.repeat({ times: 3 }));

describe("Wallets.of", () => {
  it.effect("is the list it is given", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Wallets.get, [metamask, rabby]);
    }).pipe(Effect.provide(Wallets.of([metamask, rabby]))),
  );

  it.effect("says its list once, and ends: it never changes", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Stream.runCollect(Wallets.changes), [[metamask, rabby]]);
    }).pipe(Effect.provide(Wallets.of([metamask, rabby]))),
  );

  it.effect("is no wallet at all on a server", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Wallets.get, []);
      assert.deepStrictEqual(yield* Stream.runCollect(Wallets.changes), [[]]);
    }).pipe(Effect.provide(Wallets.of([]))),
  );
});

describe("Wallets.all", () => {
  it.effect("is the lists one after the other", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Wallets.get, [metamask, rabby, ledger]);
      assert.deepStrictEqual(yield* Stream.runCollect(Wallets.changes), [
        [metamask, rabby, ledger],
      ]);
    }).pipe(Effect.provide(Wallets.all([Wallets.of([metamask, rabby]), Wallets.of([ledger])]))),
  );

  it.effect("keeps the first of two wallets with one id", () =>
    Effect.gen(function* () {
      const other = wallet("io.metamask", "A copy");
      const list = yield* Wallets.get.pipe(
        Effect.provide(Wallets.all([Wallets.of([metamask, rabby]), Wallets.of([other, ledger])])),
      );
      assert.deepStrictEqual(list, [metamask, rabby, ledger]);
    }),
  );

  it.effect("is an empty list with no source", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Wallets.get, []);
      assert.deepStrictEqual(yield* Stream.runCollect(Wallets.changes), [[]]);
    }).pipe(Effect.provide(Wallets.all([]))),
  );

  it.effect("says the whole list again each time one source changes", () =>
    Effect.gen(function* () {
      const first = yield* changing([metamask]);
      const second = yield* changing([]);
      yield* Effect.gen(function* () {
        const lists: Array<ReadonlyArray<string>> = [];
        yield* Effect.forkScoped(
          Stream.runForEach(Wallets.changes, (list) => Effect.sync(() => lists.push(ids(list)))),
        );
        yield* turn;
        yield* second.set([ledger]);
        yield* turn;
        yield* first.set([metamask, rabby]);
        yield* turn;
        // a change that changes nothing of the whole: the second source has what the first has
        yield* second.set([ledger, metamask]);
        yield* turn;
        assert.deepStrictEqual(lists, [
          ["io.metamask"],
          ["io.metamask", "com.ledger"],
          ["io.metamask", "io.rabby", "com.ledger"],
        ]);
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.metamask", "io.rabby", "com.ledger"]);
      }).pipe(Effect.provide(Wallets.all([first.layer, second.layer])));
    }),
  );

  it.effect("ends when no source can change any more, and not before", () =>
    Effect.gen(function* () {
      const source = yield* changing([metamask]);
      const fixed = Wallets.all([Wallets.of([rabby]), Wallets.of([ledger])]);
      assert.deepStrictEqual(
        yield* Stream.runCollect(Wallets.changes).pipe(Effect.provide(fixed)),
        [[rabby, ledger]],
      );
      const watching = yield* Stream.runCollect(Wallets.changes).pipe(
        Effect.provide(Wallets.all([Wallets.of([rabby]), source.layer])),
        Effect.forkChild,
      );
      yield* turn;
      assert.isUndefined(watching.pollUnsafe());
      yield* Fiber.interrupt(watching);
    }),
  );

  it.effect("puts the wallets of the browser beside a wallet of your own", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.install(extension("io.rabby", "Rabby"));
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.rabby", "com.ledger"]);
        window.install(extension("io.metamask", "MetaMask"));
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.rabby", "io.metamask", "com.ledger"]);
      }).pipe(Effect.provide(Wallets.all([Wallets.browser, Wallets.of([ledger])])));
    }),
  );
});

describe("Wallets.all, asked for more", () => {
  it.effect("loads the rest of every source at once, and lists each as soon as it is there", () =>
    Effect.gen(function* () {
      const answered = yield* Deferred.make<void>();
      const slow = yield* growing([metamask], [rabby], Deferred.await(answered));
      const quick = yield* growing([], [ledger]);
      yield* Effect.gen(function* () {
        const loading = yield* Effect.forkChild(Wallets.more);
        yield* turn;
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.metamask", "com.ledger"]);
        assert.isUndefined(loading.pollUnsafe());
        yield* Deferred.succeed(answered, undefined);
        yield* Fiber.join(loading);
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.metamask", "io.rabby", "com.ledger"]);
      }).pipe(Effect.provide(Wallets.all([slow, Wallets.of([]), quick])));
    }),
  );

  it.effect("loads the others when one cannot be reached, says so, and can be asked again", () =>
    Effect.gen(function* () {
      const failure = new Wallets.Error({
        reason: { _tag: "Unreachable" },
        message: "The list of wallets could not be loaded",
      });
      let away = true;
      const answered = yield* Deferred.make<void>();
      const first = yield* growing(
        [metamask],
        [rabby],
        Effect.suspend(() => (away ? Effect.fail(failure) : Effect.void)),
      );
      const second = yield* growing([], [ledger], Deferred.await(answered));
      yield* Effect.gen(function* () {
        const loading = yield* Effect.forkChild(Effect.flip(Wallets.more));
        yield* turn;
        assert.isUndefined(loading.pollUnsafe(), "the second one is still on its way");
        yield* Deferred.succeed(answered, undefined);
        assert.strictEqual(yield* Fiber.join(loading), failure);
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.metamask", "com.ledger"]);

        away = false;
        yield* Wallets.more;
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.metamask", "io.rabby", "com.ledger"]);
      }).pipe(Effect.provide(Wallets.all([first, second])));
    }),
  );

  it.effect("has nothing to load when no source has, so that a page does not offer it", () =>
    Effect.gen(function* () {
      assert.isUndefined((yield* Wallets.Wallets).more);
    }).pipe(
      Effect.provide(
        Wallets.all([
          Wallets.of([metamask]),
          Wallets.of([rabby]).pipe(Wallets.map((known) => known)),
        ]),
      ),
    ),
  );
});

describe("Wallets.map", () => {
  const named = Wallets.map((known) => ({ ...known, name: `My ${known.id}`, host: true }));

  it.effect("gives each wallet as it was changed, now and later", () =>
    Effect.gen(function* () {
      const source = yield* changing([metamask]);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Wallets.get, [
          { ...metamask, name: "My io.metamask", host: true },
        ]);
        yield* source.set([metamask, rabby]);
        const list = yield* Wallets.get;
        assert.deepStrictEqual(
          list.map((known) => known.name),
          ["My io.metamask", "My io.rabby"],
        );
        // the same wallet is the same object: a component that has it renders nothing new
        assert.strictEqual(list[0], (yield* Wallets.get)[0]);
      }).pipe(Effect.provide(named(source.layer)));
    }),
  );

  it.effect("changes what its source loads later too", () =>
    Effect.gen(function* () {
      const source = yield* growing([metamask], [rabby]);
      yield* Effect.gen(function* () {
        yield* Wallets.more;
        assert.deepStrictEqual(
          (yield* Wallets.get).map((known) => known.name),
          ["My io.metamask", "My io.rabby"],
        );
      }).pipe(Effect.provide(named(source)));
    }),
  );

  it.effect("ends where its source ends, and says the same list once in `all`", () =>
    Effect.gen(function* () {
      const lists = yield* Stream.runCollect(Wallets.changes);
      assert.deepStrictEqual(lists.map(ids), [["io.metamask", "io.rabby"]]);
    }).pipe(
      Effect.provide(
        Wallets.all([Wallets.of([metamask]).pipe(named), Wallets.of([rabby]).pipe(named)]),
      ),
    ),
  );
});
