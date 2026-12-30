import { afterAll, assert, beforeAll, describe, expectTypeOf, it } from "@effect/vitest";
import { Context, Data, Deferred, Effect, Exit, Fiber, Layer, Option, type Scope } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { vi } from "vite-plus/test";
import { type Address, type Call, type Hash, Signer, Tx } from "../../src/index.ts";
import * as MockPool from "../harness/mockPool.ts";
import { scripted } from "./kit.ts";

// Where `Tx.sendOnce` keeps what it sends. The three of them do the same two steps, and two of them
// make others wait. The browser here is written in the test: its storage, and its locks.

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const hashAt = (n: number) => `0x${n.toString(16).padStart(2, "0").repeat(32)}` as Hash.Hash;
const pay: Call.Call<never, never> = { to: bob, value: 1n };
const settle = Effect.repeat(Effect.yieldNow, { times: 200 }).pipe(
  // the locks of the browser are given by promises
  Effect.andThen(Effect.promise(() => new Promise((done) => setTimeout(done, 1)))),
  Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 200 })),
);

/** What the tabs of a site share: the storage, and locks that are given in the order they are asked. */
const browser = () => {
  const items = new Map<string, string>();
  const queues = new Map<string, Promise<unknown>>();
  let waiting = 0;
  const state = { refuses: false };
  const seen = <A>(use: () => A) => {
    if (state.refuses) throw new DOMException("The operation is insecure", "SecurityError");
    return use();
  };
  return {
    items,
    state,
    /** How many have a lock, or wait for one. */
    waiting: () => waiting,
    localStorage: {
      getItem: (key: string) => seen(() => items.get(key) ?? null),
      setItem: (key: string, value: string) => seen(() => void items.set(key, value)),
      removeItem: (key: string) => seen(() => void items.delete(key)),
    },
    navigator: {
      locks: {
        request: (
          name: string,
          { signal }: { readonly signal: AbortSignal },
          use: () => Promise<void>,
        ) => {
          const before = queues.get(name) ?? Promise.resolve();
          waiting++;
          const cut = new Promise<never>((_, refuse) =>
            signal.addEventListener("abort", () => refuse(new DOMException("", "AbortError"))),
          );
          cut.catch(() => {});
          const turn = Promise.race([before, cut]).then(use);
          const over = turn.then(
            () => void waiting--,
            () => void waiting--,
          );
          queues.set(name, Promise.all([before, over]));
          return turn;
        },
      },
    },
  };
};
const site = browser();
beforeAll(() => {
  vi.stubGlobal("localStorage", site.localStorage);
  vi.stubGlobal("navigator", site.navigator);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

/** A table whose key is unique, that several servers share: each step is one statement. */
const table = () => {
  const rows = new Map<string, string>();
  const servers = () =>
    Tx.Once.make({
      claim: (key, text) =>
        Effect.sync(() => {
          const there = rows.get(key);
          if (there === undefined) rows.set(key, text);
          return there ?? null;
        }),
      swap: (key, was, text) =>
        Effect.sync(() => {
          if (rows.get(key) !== was) return false;
          if (text === undefined) rows.delete(key);
          else rows.set(key, text);
          return true;
        }),
    });
  return { rows, servers };
};

type Once = Tx.Once["Service"];
const built = (layer: Layer.Layer<Tx.Once>): Once =>
  Context.get(Effect.runSync(Effect.scoped(Layer.build(layer))), Tx.Once);

let made = 0;
/** Each layer, twice as two who share what it keeps have it, and a key that no other test has. */
const all = {
  page: () => {
    const key = `invoice-${made++}`;
    return {
      key,
      one: built(Tx.Once.page),
      other: built(Layer.fresh(Tx.Once.page)),
      there: () => site.items.get(key),
      put: (text: string) => void site.items.set(key, text),
    };
  },
  stored: () => {
    const key = "invoice";
    const held = new Map<string, string>();
    const store = KeyValueStore.makeStringOnly({
      // it answers a moment later, as a folder does
      get: (key) => Effect.map(Effect.yieldNow, () => held.get(key)),
      set: (key, text) => Effect.map(Effect.yieldNow, () => void held.set(key, text)),
      remove: (key) => Effect.map(Effect.yieldNow, () => void held.delete(key)),
      clear: Effect.void,
      size: Effect.succeed(0),
      keys: Effect.succeed([]),
    });
    const once = built(
      Layer.provide(Tx.Once.stored, Layer.succeed(KeyValueStore.KeyValueStore)(store)),
    );
    return {
      key,
      one: once,
      other: once,
      there: () => held.get(key),
      put: (text: string) => void held.set(key, text),
    };
  },
  make: () => {
    const key = "invoice";
    const { rows, servers } = table();
    return {
      key,
      one: built(servers()),
      other: built(servers()),
      there: () => rows.get(key),
      put: (text: string) => void rows.set(key, text),
    };
  },
} as const;

for (const [name, setup] of Object.entries(all)) {
  describe(`Tx.Once.${name}`, { concurrent: true }, () => {
    it.effect("a claim writes when nothing is there, and gives what is there otherwise", () =>
      Effect.gen(function* () {
        const { key, one, other, there } = setup();
        assert.isUndefined(yield* Effect.scoped(one.claim(key, "a")));
        assert.strictEqual(there(), "a");
        assert.strictEqual(yield* Effect.scoped(other.claim(key, "b")), "a");
        assert.strictEqual(there(), "a");
      }),
    );

    it.effect("of ten who claim at once, one writes", () =>
      Effect.gen(function* () {
        const { key, one, other, there } = setup();
        const found = yield* Effect.forEach(
          Array.from({ length: 10 }, (_, index) => String(index)),
          (text) => Effect.scoped((Number(text) % 2 ? one : other).claim(key, text)),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual(
          found.filter((text) => text !== undefined),
          Array.from({ length: 9 }, () => there()),
        );
      }),
    );

    it.effect("a swap replaces and removes what it names, and nothing else", () =>
      Effect.gen(function* () {
        const { key, one, there, put } = setup();
        assert.isFalse(yield* one.swap(key, "a", "b"));
        assert.isUndefined(there());
        put("a");
        assert.isFalse(yield* one.swap(key, "b", "c"));
        assert.isFalse(yield* one.swap(key, "b", undefined));
        assert.strictEqual(there(), "a");
        assert.isTrue(yield* one.swap(key, "a", "b"));
        assert.strictEqual(there(), "b");
        assert.isTrue(yield* one.swap(key, "b", undefined));
        assert.isUndefined(there());
      }),
    );

    it.effect("of ten who swap the same text at once, one does", () =>
      Effect.gen(function* () {
        const { key, one, there, put } = setup();
        put("a");
        const done = yield* Effect.forEach(
          Array.from({ length: 10 }, (_, index) => String(index)),
          (text) => one.swap(key, "a", text),
          { concurrency: "unbounded" },
        );
        assert.lengthOf(
          done.filter((is) => is),
          1,
        );
        assert.strictEqual(there(), String(done.indexOf(true)));
      }),
    );

    if (name === "make") return;

    it.effect("the others who claim a key wait for the scope of the one who has it", () =>
      Effect.gen(function* () {
        const { key, one, other } = setup();
        const signed = yield* Deferred.make<void>();
        const first = yield* Effect.forkChild(
          Effect.scoped(
            Effect.andThen(
              one.claim(key, "asked"),
              Effect.andThen(Deferred.await(signed), one.swap(key, "asked", "sent")),
            ),
          ),
        );
        yield* settle;
        const second = yield* Effect.forkChild(Effect.scoped(other.claim(key, "b")));
        yield* settle;
        assert.isUndefined(second.pollUnsafe());
        // another key is another payment
        assert.isUndefined(yield* Effect.scoped(other.claim(`${key}-b`, "b")));
        yield* Deferred.succeed(signed, undefined);
        yield* Fiber.join(first);
        assert.strictEqual(yield* Fiber.join(second), "sent");
      }),
    );

    it.effect("one that gives up while it waits takes no lock with it", () =>
      Effect.gen(function* () {
        const { key, one, other } = setup();
        const held = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(one.claim(key, "a"), Effect.never)),
        );
        yield* settle;
        const waits = yield* Effect.forkChild(Effect.scoped(other.claim(key, "b")));
        yield* settle;
        yield* Fiber.interrupt(waits);
        // the one that has it is cut too, as a tab that closes
        yield* Fiber.interrupt(held);
        assert.strictEqual(yield* Effect.scoped(other.claim(key, "c")), "a");
      }),
    );
  });
}

describe("Tx.Once.page, where the browser refuses", () => {
  it.effect("its storage: a send fails before anything is signed, and no lock is left", () =>
    Effect.gen(function* () {
      const before = site.waiting();
      const signer = scripted({ account: alice, submit: () => Effect.die("It signs") });
      site.state.refuses = true;
      const error = yield* Tx.sendOnce(pay, { key: "refused" }).pipe(
        signer.provide,
        MockPool.make().provide,
        Effect.provide(Tx.Once.page),
        Effect.flip,
        Effect.ensuring(Effect.sync(() => (site.state.refuses = false))),
      );
      assert(error._tag === "TxOnceError");
      assert.strictEqual((error.cause as Error).name, "SecurityError");
      yield* settle;
      assert.strictEqual(site.waiting(), before);
    }),
  );

  it.effect("access to its locks: the wallet is not asked", () =>
    Effect.gen(function* () {
      const denied = new DOMException("The operation is insecure", "SecurityError");
      vi.stubGlobal("navigator", {
        get locks() {
          throw denied;
        },
      });
      const signer = scripted({ account: alice, submit: () => Effect.die("It signs") });
      const error = yield* Tx.sendOnce(pay, { key: "locked" }).pipe(
        signer.provide,
        MockPool.make().provide,
        Effect.provide(Tx.Once.page),
        Effect.flip,
        Effect.ensuring(Effect.sync(() => vi.stubGlobal("navigator", site.navigator))),
      );
      assert(error._tag === "TxOnceError");
      assert.strictEqual(error.cause, denied);
      assert.isEmpty(signer.asked.submits);
    }),
  );

  it.effect("its locks, on a page without HTTPS: the failure says so", () =>
    Effect.gen(function* () {
      vi.stubGlobal("navigator", {});
      const error = yield* Tx.forget("a").pipe(
        Effect.provide(Tx.Once.page),
        Effect.flip,
        Effect.ensuring(Effect.sync(() => vi.stubGlobal("navigator", site.navigator))),
      );
      assert.include(error.message, "HTTPS");
    }),
  );
});

class Down extends Data.TaggedError("Down")<{}> {}
class Db extends Context.Service<Db, Map<string, string>>()("Db") {}

describe("Tx.Once.make", () => {
  it.effect("what a step needs is given to the layer, and what it fails with is the cause", () =>
    Effect.gen(function* () {
      const rows = new Map<string, string>();
      const layer = Tx.Once.make({
        claim: (key, text) => Db.use((db) => Effect.sync(() => void db.set(key, text))),
        swap: () => Effect.fail(new Down()),
      });
      expectTypeOf(layer).toEqualTypeOf<Layer.Layer<Tx.Once, never, Db>>();
      const once = built(Layer.provide(layer, Layer.succeed(Db)(rows)));
      assert.isUndefined(yield* Effect.scoped(once.claim("a", "text")));
      assert.strictEqual(rows.get("a"), "text");
      const error = yield* Effect.flip(once.swap("a", "text", undefined));
      assert(error._tag === "TxOnceError");
      assert.instanceOf(error.cause, Down);
    }),
  );

  it.effect("a lock of a step is freed when the signer has answered, not with the layer", () =>
    Effect.gen(function* () {
      const events: Array<string> = [];
      const layer = Tx.Once.make({
        claim: () =>
          Effect.as(
            Effect.acquireRelease(
              Effect.sync(() => events.push("locked")),
              () => Effect.sync(() => events.push("freed")),
            ),
            undefined,
          ),
        swap: () => Effect.succeed(true),
      });
      expectTypeOf(layer).toEqualTypeOf<Layer.Layer<Tx.Once>>();
      yield* Effect.gen(function* () {
        const once = yield* Tx.Once;
        yield* Effect.scoped(once.claim("a", "text"));
        events.push("then");
      }).pipe(Effect.provide(layer));
      assert.deepStrictEqual(events, ["locked", "freed", "then"]);
    }),
  );

  it.effect(
    "a claim that wrote, and whose answer is lost: the key is free, and nobody signed",
    () =>
      Effect.gen(function* () {
        const rows = new Map<string, string>();
        const layer = Tx.Once.make({
          claim: (key, text) =>
            Effect.andThen(
              Effect.sync(() => rows.set(key, text)),
              Effect.never,
            ),
          swap: (key, was, text) =>
            Effect.sync(() => {
              const isThere = rows.get(key) === was;
              if (isThere && text === undefined) rows.delete(key);
              return isThere;
            }),
        });
        const signer = scripted({ account: alice, submit: () => Effect.die("It signs") });
        const send = yield* Tx.sendOnce(pay, { key: "a", timeout: "5 seconds" }).pipe(
          signer.provide,
          MockPool.make().provide,
          Effect.provide(layer),
          Effect.flip,
          Effect.forkChild,
        );
        yield* settle;
        assert.strictEqual(rows.size, 1);
        yield* TestClock.adjust("5 seconds");
        // it may be another one that has the key, and sends
        assert.strictEqual((yield* Fiber.join(send))._tag, "TxLost");
        assert.strictEqual(rows.size, 0);
      }),
  );
});

/** A person at a wallet: what each window does is said by the test. */
const wallet = (node: ReturnType<typeof MockPool.make>) => {
  const windows: Array<Deferred.Deferred<"signed" | "refused">> = [];
  let signed = 0;
  const signer = scripted({
    account: alice,
    submit: () =>
      Effect.gen(function* () {
        const window = yield* Deferred.make<"signed" | "refused">();
        windows.push(window);
        if ((yield* Deferred.await(window)) === "refused") {
          return yield* new Signer.Rejected({ message: "No" });
        }
        const hash = hashAt(++signed);
        return { _tag: "Transactions", hashes: [hash], from: alice, chainId: 31337 } as const;
      }),
  });
  return {
    windows,
    signed: () => signed,
    provide: <A, E, R>(once: Once, effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(Tx.Once, once), signer.provide, node.provide),
    /** What the person does in the window `at`. */
    answer: (at: number, how: "signed" | "refused") =>
      Effect.andThen(Deferred.succeed(windows[at]!, how), settle),
  };
};

describe("two at a time", () => {
  /** Two tabs, or two servers, over what one of the layers keeps, and one wallet. */
  const two = (name: keyof typeof all) => {
    const node = MockPool.make();
    const other = MockPool.make();
    const person = wallet(node);
    const kept = all[name]();
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.tap(Effect.forkChild(Effect.exit(effect)), settle);
    const send = Tx.sendOnce(pay, { key: kept.key });
    return {
      node,
      other,
      person,
      kept,
      one: run(person.provide(kept.one, send)),
      second: run(person.provide(kept.other, send).pipe(other.provide)),
      again: run(
        person.provide(kept.other, Effect.andThen(Tx.forget(kept.key), send)).pipe(other.provide),
      ),
    };
  };
  const tagOf = (exit: Exit.Exit<unknown, { readonly _tag: string }>) =>
    Exit.isSuccess(exit)
      ? "a receipt"
      : Option.match(Exit.findErrorOption(exit), {
          onNone: () => "no failure",
          onSome: ({ _tag }) => _tag,
        });

  for (const name of ["page", "stored"] as const) {
    it.effect(`${name}: the second waits for the window of the first, and signs nothing`, () =>
      Effect.gen(function* () {
        const { one, second, person, node, other } = two(name);
        const [a, b] = [yield* one, yield* second];
        assert.lengthOf(person.windows, 1);
        assert.isUndefined(b.pollUnsafe());
        yield* person.answer(0, "signed");
        node.include(hashAt(1));
        other.include(hashAt(1));
        yield* node.until(a);
        yield* other.until(b);
        assert.deepStrictEqual(
          [tagOf(yield* Fiber.join(a)), tagOf(yield* Fiber.join(b))],
          ["a receipt", "a receipt"],
        );
        assert.strictEqual(person.signed(), 1);
      }),
    );

    it.effect(`${name}: "pay again" while the window is open waits for it, and pays once`, () =>
      Effect.gen(function* () {
        const { one, again, person } = two(name);
        const [a, b] = [yield* one, yield* again];
        assert.isUndefined(b.pollUnsafe());
        yield* person.answer(0, "signed");
        assert.lengthOf(person.windows, 1);
        assert.strictEqual(person.signed(), 1);
        yield* Fiber.interrupt(a);
        yield* Fiber.interrupt(b);
      }),
    );
  }

  it.effect("page: the first is refused in the wallet, and the second asks", () =>
    Effect.gen(function* () {
      const { one, person, kept, node } = two("page");
      const a = yield* one;
      // another program of the same site: it does not share the answer
      const elsewhere = { ...kept.other };
      const b = yield* Effect.forkChild(
        Effect.exit(person.provide(elsewhere, Tx.sendOnce(pay, { key: kept.key }))),
      );
      yield* settle;
      yield* person.answer(0, "refused");
      assert.strictEqual(tagOf(yield* Fiber.join(a)), "SignerRejected");
      assert.lengthOf(person.windows, 2);
      yield* person.answer(1, "signed");
      node.include(hashAt(1));
      yield* node.until(b);
      assert.strictEqual(tagOf(yield* Fiber.join(b)), "a receipt");
    }),
  );

  for (const name of ["page", "make"] as const) {
    it.effect(`${name}: a wait that ends late leaves what was paid since`, () =>
      Effect.gen(function* () {
        const { one, second, person, node, other, kept } = two(name);
        const a = yield* one;
        yield* person.answer(0, "signed");
        const b = yield* second;
        // it reverts. The node of the second has the block later
        node.include(hashAt(1), false);
        yield* node.until(a);
        assert.strictEqual(tagOf(yield* Fiber.join(a)), "TxReverted");
        assert.isUndefined(kept.there());
        // the person pays again, and the second hears of the first
        const paid = yield* one;
        yield* person.answer(1, "signed");
        const text = kept.there();
        assert.include(text, hashAt(2));
        other.include(hashAt(1), false);
        yield* other.until(b);
        assert.strictEqual(tagOf(yield* Fiber.join(b)), "TxReverted");
        assert.strictEqual(kept.there(), text);
        yield* Fiber.interrupt(paid);
      }),
    );
  }

  it.effect("make: the second does not wait, and somebody has to look", () =>
    Effect.gen(function* () {
      const { one, second, person } = two("make");
      const [a, b] = [yield* one, yield* second];
      assert.strictEqual(tagOf(yield* Fiber.join(b)), "TxLost");
      assert.lengthOf(person.windows, 1);
      yield* Fiber.interrupt(a);
    }),
  );

  it.effect("make: freed while the window is open, the first does not touch what came after", () =>
    Effect.gen(function* () {
      const { one, again, person, kept } = two("make");
      const [a, b] = [yield* one, yield* again];
      assert.lengthOf(person.windows, 2);
      yield* person.answer(1, "signed");
      const text = kept.there();
      assert.include(text, hashAt(1));
      yield* person.answer(0, "refused");
      assert.strictEqual(tagOf(yield* Fiber.join(a)), "SignerRejected");
      assert.strictEqual(kept.there(), text);
      yield* Fiber.interrupt(b);
    }),
  );
});

describe("Tx.forget", () => {
  const over = (text: string | undefined) => {
    const { rows, servers } = table();
    if (text !== undefined) rows.set("a", text);
    return Effect.as(Effect.provide(Tx.forget("a"), servers()), rows);
  };
  const id = hashAt(1);
  const sent = {
    _tag: "Transactions",
    hashes: [hashAt(2)],
    from: alice,
    chainId: 1,
  };
  const batch = { _tag: "Handle", kind: "eip5792", id, from: alice, chainId: 1 };

  const cases: ReadonlyArray<readonly [string, string | undefined, boolean]> = [
    ["nothing is there", undefined, true],
    ["a wallet was asked", JSON.stringify({ _tag: "Asked", id, calls: id }), true],
    [
      "a wallet was asked for a batch",
      JSON.stringify({ _tag: "Asked", id, calls: id, sent: batch }),
      true,
    ],
    ["a key was about to sign", JSON.stringify({ _tag: "Unsigned", id, calls: id }), true],
    ["it was sent", JSON.stringify({ _tag: "Sent", calls: id, sent }), false],
    ["it is of another program", "dark", false],
  ];
  for (const [name, text, frees] of cases) {
    it.effect(`${name}: ${frees ? "the key is free" : "it stays"}`, () =>
      Effect.gen(function* () {
        assert.strictEqual((yield* over(text)).get("a"), frees ? undefined : text);
      }),
    );
  }

  it("its types", () => {
    expectTypeOf(Tx.forget("a")).toEqualTypeOf<Effect.Effect<void, Tx.OnceError, Tx.Once>>();
    expectTypeOf<Effect.Services<ReturnType<Once["claim"]>>>().toEqualTypeOf<Scope.Scope>();
  });
});
