import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { TestClock } from "effect/testing";
import { type Address, type Call, type Hash, Signer, type Transport, Tx } from "../../src/index.ts";
import type { Receipt } from "../../src/rpc.ts";
import { Reverted } from "../../src/signer/Estimate.ts";
import * as MockPool from "../harness/mockPool.ts";
import { scripted } from "./kit.ts";

// What `Tx.sendOnce` writes and when, and how many signatures it asks for. The signer, the store and
// the node are written here: a reload is a second call that finds the store as the first one left it.

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const hash = `0x${"c0".repeat(32)}` as Hash.Hash;
const pay: Call.Call<never, never> = { to: bob, value: 1n };
const key = "invoice-7";
const pending: Tx.Pending = { _tag: "Transactions", hashes: [hash], from: alice, chainId: 31337 };

type Submit = Signer.Sender["Service"]["submit"];

/** What a text under a key says: what was sent, or its tag, or the text itself when it is none. */
const said = (text: string | undefined): unknown => {
  if (text === undefined || !text.startsWith('{"_tag"')) return text;
  const { _tag, sent } = JSON.parse(text);
  if (sent === undefined) return _tag;
  return sent;
};
const isAsked = (text: string | undefined) => said(text) === "Asked";

/** The service of a layer, built once: what a page or a process has. */
const built = (layer: Layer.Layer<Tx.Once>) => Effect.runSync(Effect.scoped(Layer.build(layer)));

/** A store in memory that says what was written, in order, and refuses the writes a test names. */
const storing = (
  refuses: (text: string | undefined) => boolean = () => false,
  hangs: (text: string | undefined) => boolean = () => false,
) => {
  const held = new Map<string, string>();
  const wrote: Array<unknown> = [];
  const write = (key: string, value: string | undefined) =>
    Effect.suspend(() => {
      wrote.push(said(value));
      if (hangs(value)) return Effect.never;
      if (refuses(value)) {
        return Effect.fail(
          new KeyValueStore.KeyValueStoreError({ method: "set", key, message: "It is full" }),
        );
      }
      if (value === undefined) held.delete(key);
      else held.set(key, value);
      return Effect.void;
    });
  const store = KeyValueStore.makeStringOnly({
    get: (key) => Effect.sync(() => held.get(key)),
    set: write,
    remove: (key) => write(key, undefined),
    clear: Effect.sync(() => held.clear()),
    size: Effect.sync(() => held.size),
    keys: Effect.sync(() => [...held.keys()]),
  });
  const Once = Layer.provide(Tx.Once.stored, Layer.succeed(KeyValueStore.KeyValueStore)(store));
  return {
    held,
    wrote,
    kept: () => said(held.get(key)),
    provide: Effect.provide(built(Once)),
  };
};

/** A person's page: one node and one store, and a signer that does what the test says. */
const page = (
  submit: Submit,
  {
    store = storing(),
    node = MockPool.make(),
    atomic = "supported",
    status,
  }: {
    readonly store?: ReturnType<typeof storing>;
    readonly node?: ReturnType<typeof MockPool.make>;
    readonly atomic?: "supported" | "unsupported";
    readonly status?: Signer.Sender["Service"]["status"];
  } = {},
) => {
  const signer = scripted({
    account: alice,
    capabilities: () => Effect.succeed({ atomic, unattended: false, all: {} } as never),
    submit,
    ...(status !== undefined && { status }),
  });
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(signer.provide, store.provide, node.provide);
  return {
    node,
    store,
    provide,
    /** How many times the signer was asked. */
    asked: () => signer.asked.submits.length,
    requests: signer.asked.submits,
    /** The payment, with blocks until it is over. */
    send: (calls: Tx.Step["calls"] | typeof pay = pay) =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.exit(provide(Tx.sendOnce(calls, { key }))));
        yield* node.until(fiber);
        return yield* Effect.flatten(Fiber.join(fiber));
      }),
  };
};

/** A signer whose transaction is in a block at once. */
const mined =
  (node: ReturnType<typeof MockPool.make>): Submit =>
  () =>
    Effect.sync(() => {
      node.include(hash);
      return pending;
    });

/** What was sent is under the key, to be waited for. */
const isKept = (store: ReturnType<typeof storing>, sent: Tx.Pending) =>
  assert.deepStrictEqual(store.kept(), JSON.parse(Tx.toJson(sent)));

const lost = (cause: Signer.Error) =>
  new Tx.Lost({ reason: { _tag: "Unanswered" }, receipts: [], cause });
const unknown = new Signer.Error({ reason: { _tag: "Unknown" }, message: "Nobody knows" });

describe("Tx.sendOnce", { concurrent: true }, () => {
  it.effect("writes before the signer is asked, and its answer before the wait", () =>
    Effect.gen(function* () {
      const store = storing();
      const node = MockPool.make();
      const seen: Array<unknown> = [];
      const { send } = page(
        () => Effect.suspend(() => (seen.push(store.kept()), mined(node)(null as never))),
        {
          store,
          node,
        },
      );
      const receipt = (yield* send()) as Receipt.Receipt;
      assert.strictEqual(receipt.transactionHash, hash);
      assert.deepStrictEqual(seen, ["Asked"]);
      assert.deepStrictEqual(store.wrote, ["Asked", JSON.parse(Tx.toJson(pending))]);
    }),
  );

  it.effect("paid already: the same receipt, and no signature", () =>
    Effect.gen(function* () {
      const node = MockPool.make();
      const { send, asked } = page(mined(node), { node });
      const first = yield* send();
      assert.deepStrictEqual(yield* send(), first);
      assert.strictEqual(asked(), 1);
    }),
  );

  it.effect("the page is closed during the wait: the next one waits, and signs nothing", () =>
    Effect.gen(function* () {
      const first = page(() => Effect.succeed(pending));
      const { store, node } = first;
      const closed = yield* Effect.forkChild(first.provide(Tx.sendOnce(pay, { key })));
      while (store.wrote.length < 2) yield* Effect.yieldNow;
      yield* Fiber.interrupt(closed);
      node.include(hash);
      const next = page(() => Effect.die("It signs again"), { store, node });
      assert.strictEqual(((yield* next.send()) as Receipt.Receipt).transactionHash, hash);
      assert.strictEqual(next.asked(), 0);
    }),
  );

  it.effect("the page is closed while the wallet asks: lost, until somebody frees the key", () =>
    Effect.gen(function* () {
      const first = page(() => Effect.never);
      const { store, node } = first;
      const closed = yield* Effect.forkChild(first.provide(Tx.sendOnce(pay, { key })));
      while (first.asked() === 0) yield* Effect.yieldNow;
      yield* Fiber.interrupt(closed);
      const next = page(mined(node), { store, node });
      for (let click = 0; click < 2; click++) {
        const error = yield* Effect.flip(next.send());
        assert(error._tag === "TxLost");
        assert.deepStrictEqual(error.reason, { _tag: "Unanswered" });
        assert.include(String((error.cause as Error).message), key);
      }
      assert.strictEqual(next.asked(), 0);
      yield* store.provide(Tx.forget(key));
      yield* next.send();
      assert.strictEqual(next.asked(), 1);
    }),
  );

  it.effect("what is no text of ours under the key is as good as asked", () =>
    Effect.gen(function* () {
      const { send, asked, store } = page(() => Effect.die("It signs"));
      store.held.set(key, "{}");
      const error = yield* Effect.flip(send());
      assert(error._tag === "TxLost");
      assert.deepStrictEqual(error.reason, { _tag: "Unreadable", begins: "{}" });
      assert.strictEqual(asked(), 0);
      assert.strictEqual(store.held.get(key), "{}");
    }),
  );

  it.effect(
    "several calls as one: the page is closed, and the wallet is asked about the batch",
    () =>
      Effect.gen(function* () {
        const first = page(() => Effect.never);
        const { store, node } = first;
        const closed = yield* Effect.forkChild(first.provide(Tx.sendOnce([pay, pay], { key })));
        while (first.asked() === 0) yield* Effect.yieldNow;
        yield* Fiber.interrupt(closed);
        const id = first.requests[0]!.id!;
        assert.match(id, /^0x[0-9a-f]{64}$/);
        const handle = {
          _tag: "Handle",
          kind: "eip5792",
          id,
          from: alice,
          chainId: 31337,
        } as const;
        isKept(store, handle);

        const about: Array<Tx.Handle> = [];
        const next = page(() => Effect.die("It signs again"), {
          store,
          node,
          status: (handle) => {
            about.push(handle);
            return Effect.fail(unknown);
          },
        });
        const error = yield* Effect.flip(next.send([pay, pay]));
        assert(error._tag === "TxLost");
        assert.deepStrictEqual(error.pending, handle);
        assert.deepStrictEqual(about[0], handle);
        isKept(store, handle);
      }),
  );

  describe("nothing was sent: the key is free again", () => {
    const refusals: ReadonlyArray<readonly [string, Effect.Error<ReturnType<Submit>>]> = [
      ["refused in the wallet", new Signer.Rejected({ message: "No" })],
      ["not supported", new Tx.Unsupported({ reason: { _tag: "Signing" }, message: "No" })],
      ["it would revert", new Reverted({ data: "0x" })],
    ];
    for (const [name, refusal] of refusals) {
      it.effect(name, () =>
        Effect.gen(function* () {
          const { send, asked, store } = page(() => Effect.fail(refusal));
          yield* Effect.flip(send());
          assert.strictEqual(store.held.size, 0);
          yield* Effect.flip(send());
          assert.strictEqual(asked(), 2);
        }),
      );
    }

    it.effect("several calls the signer does not take as one: it is not asked", () =>
      Effect.gen(function* () {
        const { send, asked, store } = page(() => Effect.die("It signs"), {
          atomic: "unsupported",
        });
        const error = yield* Effect.flip(send([pay, pay]));
        assert(error._tag === "TxUnsupported");
        assert.strictEqual(error.reason._tag, "Atomic");
        assert.deepStrictEqual([asked(), store.held.size], [0, 0]);
      }),
    );
  });

  describe("it may have been sent: the key stays", () => {
    it.effect("the signer did not say", () =>
      Effect.gen(function* () {
        const { send, asked, store } = page(() => Effect.fail(lost(unknown)));
        yield* Effect.flip(send());
        assert.strictEqual(store.kept(), "Asked");
        yield* Effect.flip(send());
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("it did not say, and gave what can be waited for: that is written", () =>
      Effect.gen(function* () {
        const { reason, receipts, cause } = lost(unknown);
        const { send, node, store, asked } = page(() =>
          Effect.fail(new Tx.Lost({ reason, receipts, cause: cause!, pending })),
        );
        yield* Effect.flip(send());
        isKept(store, pending);
        node.include(hash);
        yield* send();
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("a part of it went out", () =>
      Effect.gen(function* () {
        const { send, store } = page(() =>
          Effect.fail(
            new Tx.Partial({
              sent: pending as Tx.Transactions,
              receipts: [],
              failedAt: 1,
              cause: unknown,
            }) as never,
          ),
        );
        assert.strictEqual((yield* Effect.flip(send()))._tag, "TxPartial");
        assert.strictEqual(store.kept(), "Asked");
      }),
    );

    it.effect("the signer dies", () =>
      Effect.gen(function* () {
        const { send, store } = page(() => Effect.die("A bug"));
        assert.isTrue(Exit.isFailure(yield* Effect.exit(send())));
        assert.strictEqual(store.kept(), "Asked");
      }),
    );

    it.effect("nobody answers the wait: lost, with what was sent", () =>
      Effect.gen(function* () {
        const node = MockPool.make();
        const { send, store } = page(() => Effect.sync(() => ((node.state.down = true), pending)), {
          node,
        });
        const error = yield* Effect.flip(send());
        assert(error._tag === "TxLost");
        assert.deepStrictEqual(error.pending, pending);
        isKept(store, pending);
      }),
    );
  });

  describe("two at a time", () => {
    it.effect("a double click is one signature, and the same receipt", () =>
      Effect.gen(function* () {
        const answer = yield* Deferred.make<void>();
        const node = MockPool.make();
        const { provide, asked } = page(
          (request) => Effect.andThen(Deferred.await(answer), mined(node)(request)),
          { node },
        );
        const click = Effect.forkChild(provide(Tx.sendOnce(pay, { key })));
        const [first, second] = [yield* click, yield* click];
        while (asked() === 0) yield* Effect.yieldNow;
        yield* Deferred.succeed(answer, undefined);
        yield* node.until(second);
        assert.deepStrictEqual(yield* Fiber.join(first), yield* Fiber.join(second));
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("both are told of a refusal, and the wallet asked once", () =>
      Effect.gen(function* () {
        const answer = yield* Deferred.make<void>();
        const { provide, asked } = page(() =>
          Effect.andThen(
            Deferred.await(answer),
            Effect.fail(new Signer.Rejected({ message: "No" })),
          ),
        );
        const click = Effect.forkChild(Effect.flip(provide(Tx.sendOnce(pay, { key }))));
        const [first, second] = [yield* click, yield* click];
        while (asked() === 0) yield* Effect.yieldNow;
        yield* Deferred.succeed(answer, undefined);
        const errors = [yield* Fiber.join(first), yield* Fiber.join(second)];
        assert.deepStrictEqual(
          errors.map(({ _tag }) => _tag),
          ["SignerRejected", "SignerRejected"],
        );
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("the first gives up while the wallet asks: the second does not sign", () =>
      Effect.gen(function* () {
        const { provide, asked } = page(() => Effect.never);
        const first = yield* Effect.forkChild(provide(Tx.sendOnce(pay, { key })));
        const second = yield* Effect.forkChild(Effect.flip(provide(Tx.sendOnce(pay, { key }))));
        while (asked() === 0) yield* Effect.yieldNow;
        yield* Fiber.interrupt(first);
        assert.strictEqual((yield* Fiber.join(second))._tag, "TxLost");
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("two keys are two payments", () =>
      Effect.gen(function* () {
        const node = MockPool.make();
        const { provide, asked } = page(mined(node), { node });
        const both = yield* Effect.forkChild(
          provide(
            Effect.forEach(["a", "b"], (key) => Tx.sendOnce(pay, { key }), {
              concurrency: "unbounded",
            }),
          ),
        );
        yield* node.until(both);
        yield* Fiber.join(both);
        assert.strictEqual(asked(), 2);
      }),
    );
  });

  describe("a time limit", () => {
    const timeout = "1 minute";
    const isLost = (error: { readonly _tag: string }) => {
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual(error.reason, { _tag: "TimedOut" });
      return error;
    };
    const isUnsent = (error: { readonly _tag: string }) => {
      assert.instanceOf(error, Signer.Error);
      assert.deepStrictEqual(error.reason, { _tag: "TimedOut" });
    };
    /** The failure of what has a minute, once the minute is over and not before. */
    const after = <A, E>(fiber: Fiber.Fiber<A, E>) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("59 seconds");
        assert.isUndefined(fiber.pollUnsafe(), "it ended before its limit");
        yield* TestClock.adjust("1 second");
        assert.isDefined(fiber.pollUnsafe(), "it goes on after its limit");
        return yield* Effect.flip(Fiber.join(fiber));
      });
    const two = [pay, pay];
    /** A signer that does not say what it can do: the calls are never planned. */
    const planless = (store = storing()) => {
      const asked: Array<string> = [];
      const signer = scripted({
        account: alice,
        capabilities: () =>
          Effect.andThen(
            Effect.sync(() => asked.push("")),
            Effect.never,
          ),
      });
      return {
        store,
        asked,
        provide: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          effect.pipe(signer.provide, store.provide, MockPool.make().provide),
      };
    };

    it.effect("the signer never says where it signs: the key may hold a payment already", () =>
      Effect.gen(function* () {
        const store = storing();
        const signer = scripted({ signsHere: () => Effect.never });
        const send = Tx.sendOnce(pay, { key, timeout }).pipe(
          signer.provide,
          store.provide,
          MockPool.make().provide,
        );
        assert.isUndefined(isLost(yield* after(yield* Effect.forkChild(send))).pending);
        assert.deepStrictEqual(store.wrote, []);
        assert.deepStrictEqual(signer.asked.submits, []);
      }),
    );

    it.effect("nothing was asked yet: nothing was sent, and the key is free", () =>
      Effect.gen(function* () {
        const { store, provide } = planless();
        const send = provide(Tx.sendOnce(two, { key, timeout }));
        isUnsent(yield* after(yield* Effect.forkChild(send)));
        assert.deepStrictEqual(store.wrote, ["Asked", undefined]);
      }),
    );

    it.effect("the wallet shows its prompt: lost, and the next call does not sign", () =>
      Effect.gen(function* () {
        const { store, provide, asked } = page(() => Effect.never);
        const send = provide(Tx.sendOnce(pay, { key, timeout }));
        assert.isUndefined(isLost(yield* after(yield* Effect.forkChild(send))).pending);
        assert.strictEqual(store.kept(), "Asked");
        const next = yield* Effect.flip(send);
        assert(next._tag === "TxLost");
        assert.deepStrictEqual(next.reason, { _tag: "Unanswered" });
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("it was sent: lost with it, and the next call waits for it", () =>
      Effect.gen(function* () {
        const { store, node, provide, asked, send } = page(() => Effect.succeed(pending));
        const limited = provide(Tx.sendOnce(pay, { key, timeout }));
        const error = isLost(yield* after(yield* Effect.forkChild(limited)));
        assert.deepStrictEqual(error.pending, pending);
        isKept(store, pending);
        node.include(hash);
        assert.strictEqual(((yield* send()) as Receipt.Receipt).transactionHash, hash);
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("is one limit for the signature and the wait, piped too", () =>
      Effect.gen(function* () {
        const { provide } = page(() => Effect.delay(Effect.succeed(pending), "40 seconds"));
        const send = provide(Tx.sendOnce(pay, { key }).pipe(Tx.timeout(timeout)));
        const error = isLost(yield* after(yield* Effect.forkChild(send)));
        assert.deepStrictEqual(error.pending, pending);
      }),
    );

    it.effect("a double click: each keeps to its own", () =>
      Effect.gen(function* () {
        const answer = yield* Deferred.make<void>();
        const node = MockPool.make();
        const { provide, asked } = page(
          (request) => Effect.andThen(Deferred.await(answer), mined(node)(request)),
          { node },
        );
        const first = yield* Effect.forkChild(provide(Tx.sendOnce(pay, { key })));
        while (asked() === 0) yield* Effect.yieldNow;
        const second = yield* Effect.forkChild(provide(Tx.sendOnce(pay, { key, timeout })));
        // the first one may still have it signed
        assert.isUndefined(isLost(yield* after(second)).pending);
        yield* Deferred.succeed(answer, undefined);
        yield* node.until(first);
        assert.strictEqual(((yield* Fiber.join(first)) as Receipt.Receipt).transactionHash, hash);
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("the first gives up before it asks: the second one asks", () =>
      Effect.gen(function* () {
        const { store, asked, provide } = planless();
        const first = yield* Effect.forkChild(provide(Tx.sendOnce(two, { key, timeout })));
        while (asked.length === 0) yield* Effect.yieldNow;
        const second = yield* Effect.forkChild(provide(Tx.sendOnce(two, { key })));
        isUnsent(yield* after(first));
        yield* TestClock.adjust("1 second");
        assert.isUndefined(second.pollUnsafe(), "it fails with the limit of the first");
        assert.lengthOf(asked, 2);
        assert.deepStrictEqual(store.wrote, ["Asked", undefined, "Asked"]);
        yield* Fiber.interrupt(second);
      }),
    );
  });

  describe("how the wait ended", () => {
    const reverted = (hash: Hash.Hash) => new Set([hash]);
    /** A node on which some transactions reverted. */
    const failing = (hashes: ReadonlyArray<Hash.Hash>, failed: ReadonlySet<Hash.Hash>) => {
      const node = MockPool.make();
      return { node, include: () => hashes.forEach((h) => node.include(h, !failed.has(h))) };
    };

    it.effect("reverted: the calls may be signed again", () =>
      Effect.gen(function* () {
        const { node, include } = failing([hash], reverted(hash));
        const { send, store } = page(() => Effect.sync(() => (include(), pending)), { node });
        assert.strictEqual((yield* Effect.flip(send()))._tag, "TxReverted");
        assert.strictEqual(store.held.size, 0);
      }),
    );

    it.effect("one of two reverted: the other was made, and the key stays", () =>
      Effect.gen(function* () {
        const other = `0x${"c1".repeat(32)}` as Hash.Hash;
        const { node, include } = failing([hash, other], reverted(other));
        const two: Tx.Pending = { ...pending, hashes: [hash, other] } as never;
        const { send, store } = page(() => Effect.sync(() => (include(), two)), { node });
        assert.strictEqual((yield* Effect.flip(send([pay, pay])))._tag, "TxReverted");
        isKept(store, two);
      }),
    );
  });

  it.effect(
    "the calls of a smart account revert in a transaction that is a success: free again",
    () =>
      Effect.gen(function* () {
        const node = MockPool.make();
        node.include(hash);
        const handle = { _tag: "Handle", kind: "erc4337", id: "0x1", from: alice, chainId: 31337 };
        const { send, store } = page(() => Effect.succeed(handle as Tx.Handle), {
          node,
          status: () => Effect.succeed({ _tag: "Reverted", hashes: [hash], call: 0, data: "0x" }),
        });
        const error = yield* Effect.flip(send());
        assert(error._tag === "TxReverted");
        assert.deepStrictEqual(
          error.receipts.map(({ status }) => status),
          ["success"],
        );
        assert.strictEqual(store.held.size, 0);
      }),
  );

  describe("the store hangs", () => {
    it.effect("on the first write: it can be given up, and the wallet is not asked", () =>
      Effect.gen(function* () {
        const { provide, asked } = page(() => Effect.die("It signs"), {
          store: storing(undefined, isAsked),
        });
        const send = yield* Effect.forkChild(provide(Tx.sendOnce(pay, { key })));
        yield* Effect.repeat(Effect.yieldNow, { times: 100 });
        const cut = yield* Effect.forkChild(Fiber.interrupt(send));
        yield* TestClock.adjust("10 seconds");
        yield* Fiber.join(cut);
        assert.strictEqual(asked(), 0);
      }),
    );

    it.effect("after the wallet answered: the receipt is given ten seconds later", () =>
      Effect.gen(function* () {
        const node = MockPool.make();
        const { provide, store, send, asked } = page(mined(node), {
          node,
          store: storing(undefined, (text) => text !== undefined && !isAsked(text)),
        });
        const sending = yield* Effect.forkChild(provide(Tx.sendOnce(pay, { key })));
        yield* Effect.repeat(Effect.yieldNow, { times: 100 });
        yield* TestClock.adjust("9 seconds");
        assert.isUndefined(sending.pollUnsafe());
        yield* TestClock.adjust("1 second");
        const receipt = (yield* Fiber.join(sending)) as Receipt.Receipt;
        assert.strictEqual(receipt.transactionHash, hash);
        assert.strictEqual(store.kept(), "Asked");
        assert.strictEqual((yield* Effect.flip(send()))._tag, "TxLost");
        assert.strictEqual(asked(), 1);
      }),
    );

    it.effect("after the wallet refused: the refusal is given ten seconds later", () =>
      Effect.gen(function* () {
        const { provide } = page(() => Effect.fail(new Signer.Rejected({ message: "No" })), {
          store: storing(undefined, (text) => text === undefined),
        });
        const sending = yield* Effect.forkChild(Effect.flip(provide(Tx.sendOnce(pay, { key }))));
        yield* Effect.repeat(Effect.yieldNow, { times: 100 });
        yield* TestClock.adjust("10 seconds");
        assert.strictEqual((yield* Fiber.join(sending))._tag, "SignerRejected");
      }),
    );
  });

  describe("the store fails", () => {
    it.effect("before the signer is asked: nothing is sent", () =>
      Effect.gen(function* () {
        const { send, asked } = page(() => Effect.die("It signs"), { store: storing(() => true) });
        assert.strictEqual((yield* Effect.flip(send()))._tag, "TxOnceError");
        assert.strictEqual(asked(), 0);
      }),
    );

    it.effect("after it: the receipt is given, and the next call signs nothing", () =>
      Effect.gen(function* () {
        const node = MockPool.make();
        const store = storing((text) => !isAsked(text));
        const { send, asked } = page(mined(node), { node, store });
        assert.strictEqual(((yield* send()) as Receipt.Receipt).transactionHash, hash);
        assert.strictEqual((yield* Effect.flip(send()))._tag, "TxLost");
        assert.strictEqual(asked(), 1);
      }),
    );
  });

  it.effect("other calls under the key are not sent, and the failure has what was", () =>
    Effect.gen(function* () {
      const node = MockPool.make();
      const { send, asked, store, provide } = page(mined(node), { node });
      yield* send();
      const text = store.held.get(key);
      const others = [
        { ...pay, value: 2n },
        { ...pay, to: alice },
        { ...pay, data: "0x01" },
        [pay, pay],
      ] as const;
      for (const calls of others) {
        const error = yield* Effect.flip(send(calls));
        assert(error._tag === "TxUnsupported" && error.reason._tag === "OtherCalls");
        assert.include(error.message, key);
        const { sent } = error.reason;
        assert.deepStrictEqual(sent, pending);
        const [receipt] = yield* provide(Tx.wait(sent));
        assert.strictEqual(receipt!.transactionHash, hash);
      }
      assert.strictEqual(asked(), 1);
      assert.strictEqual(store.held.get(key), text);
      // a list of the same call is the same payment
      assert.strictEqual(
        ((yield* send([pay])) as Array<Receipt.Receipt>)[0]!.transactionHash,
        hash,
      );
    }),
  );

  it.effect("other calls at the same time wait for the first, and fail", () =>
    Effect.gen(function* () {
      const answer = yield* Deferred.make<void>();
      const { provide, asked } = page(() => Effect.as(Deferred.await(answer), pending));
      const first = yield* Effect.forkChild(provide(Tx.sendOnce(pay, { key })));
      while (asked() === 0) yield* Effect.yieldNow;
      const second = yield* Effect.forkChild(
        Effect.flip(provide(Tx.sendOnce({ to: alice }, { key }))),
      );
      yield* Effect.repeat(Effect.yieldNow, { times: 100 });
      assert.isUndefined(second.pollUnsafe());
      yield* Deferred.succeed(answer, undefined);
      assert.strictEqual((yield* Fiber.join(second))._tag, "TxUnsupported");
      assert.strictEqual(asked(), 1);
      yield* Fiber.interrupt(first);
    }),
  );

  it.effect("other calls, where a wallet did not answer: somebody has to look first", () =>
    Effect.gen(function* () {
      const { send, asked } = page(() => Effect.fail(lost(unknown)));
      yield* Effect.flip(send());
      assert.strictEqual((yield* Effect.flip(send({ to: alice, value: 1n })))._tag, "TxLost");
      assert.strictEqual(asked(), 1);
    }),
  );

  it.effect("sent on another chain: it says so, and signs nothing", () =>
    Effect.gen(function* () {
      const first = page(() => Effect.succeed({ ...pending, chainId: 10 }));
      const { store } = first;
      assert.strictEqual((yield* Effect.flip(first.send()))._tag, "TransportUnknownChain");
      const elsewhere = store.held.get(key);
      const { send, asked } = page(() => Effect.die("It signs"), { store });
      assert.strictEqual((yield* Effect.flip(send()))._tag, "TransportUnknownChain");
      assert.strictEqual(asked(), 0);
      assert.strictEqual(store.held.get(key), elsewhere);
    }),
  );

  it.effect("no call: nothing is asked and nothing written", () =>
    Effect.gen(function* () {
      const { send, asked, store } = page(() => Effect.die("It signs"));
      assert.deepStrictEqual(yield* send([]), []);
      assert.deepStrictEqual([asked(), store.wrote.length], [0, 0]);
    }),
  );

  it("its types: those of Tx.send, a Tx.Once and what that fails with", () => {
    const one = Tx.sendOnce(pay, { key });
    expectTypeOf<Effect.Success<typeof one>>().toEqualTypeOf<Receipt.Receipt>();
    expectTypeOf<Effect.Services<typeof one>>().toEqualTypeOf<
      Tx.Once | Signer.Sender | Transport.Transport
    >();
    const sent = Tx.send(pay);
    expectTypeOf<Effect.Error<typeof sent>>().toExtend<Effect.Error<typeof one>>();
    expectTypeOf<Tx.OnceError>().toExtend<Effect.Error<typeof one>>();
    // @ts-expect-error a payment has a name
    void (() => Tx.sendOnce(pay, {}));
    // @ts-expect-error what was sent is written before it is waited for
    void (() => Tx.sendOnce(pay, { key, sync: "1 second" }));
  });
});
