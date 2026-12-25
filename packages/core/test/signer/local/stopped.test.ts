import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { keccak256, parseTransaction } from "viem";
import { type Call, Signer, Transport, Tx } from "../../../src/index.ts";
import { cut } from "../../harness/cut.ts";
import * as MockChain from "../../harness/mockChain.ts";
import * as MockPool from "../../harness/mockPool.ts";
import { table } from "../../tx/table.ts";
import * as Counter from "../../../src/signer/local/counter.ts";
import { look, quiet } from "../../../src/signer/local/look.ts";
import { once } from "../../../src/tx/wait/shared.ts";
import { alice, ANVIL, bob, carol, keyOf, pay } from "./kit.ts";

// A server that keeps one runtime for all its requests, and stops what a request asked once its
// visitor is gone, as Cloudflare Workers do. A send that is stopped is not interrupted: it hears no
// answer, and its timers never go off. Another visitor pays from the same account afterwards.

const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
const forBob = pay(bob.address, 1n);
const forCarol = pay(carol.address, 2n);

/** Alice's key, whose signatures wait for something. */
const signing = (waits: Effect.Effect<void>, options?: Signer.LocalOptions) =>
  Signer.fromSign(
    {
      address: alice.address,
      sign: (digest) =>
        Effect.andThen(
          waits,
          Effect.promise(() => alice.viem.sign({ hash: digest })),
        ),
    },
    options,
  );

/** What the node says of the gas. */
const PRICES: Record<string, unknown> = {
  eth_estimateGas: "0x5208",
  eth_gasPrice: "0x3b9aca00",
  eth_maxPriorityFeePerGas: "0x3b9aca00",
};

/** A node, on which one request of the first visitor is not answered before `comesBack`. */
const server = (leftAt = Infinity, arrives = true) => {
  const node = MockPool.make();
  const comesBack = Deferred.makeUnsafe<void>();
  const asked: Array<string> = [];
  /** The chain is known: the transport asks for it once, for everybody. */
  let isKnown = false;
  let fills = 0;
  const on = <A, E>(test: Effect.Effect<A, E, Transport.Transport>) =>
    Effect.gen(function* () {
      const { request } = yield* Transport.Transport;
      const transport = Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => {
            // what an empty transaction asks for, which fills a nonce: the first time for good
            if (method === "eth_estimateGas" && ++fills === 1) return Effect.never;
            if (method in PRICES) return Effect.succeed(PRICES[method]);
            if (!isKnown || asked.push(method) - 1 !== leftAt) return request(method, params);
            const arriving = arrives ? Effect.exit(request(method, params)) : Effect.void;
            const back = Effect.andThen(arriving, Deferred.await(comesBack)).pipe(
              // what one request asked cannot be aborted from another one
              Effect.onInterrupt(() => Effect.die(new Error("on behalf of a different request"))),
            );
            return Effect.andThen(back, request(method, params));
          }),
      });
      return yield* Effect.gen(function* () {
        yield* Transport.chainId;
        isKnown = true;
        return yield* test;
      }).pipe(Effect.provideService(Transport.Transport, transport));
    }).pipe(node.provide);
  /** What was mined, by who it pays. */
  const paid = () => {
    const raws = [...new Set(node.sends)].map((raw) => parseTransaction(raw));
    return raws.filter(({ nonce = 0 }) => nonce < node.state.mined).map(({ to }) => to);
  };
  /** What a send ends with, while blocks are mined. */
  const ended = <A, E, R>(send: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.result(send));
      yield* node.until(fiber, 40);
      assert.isDefined(fiber.pollUnsafe(), "it waits for good");
      return yield* Fiber.join(fiber);
    });
  return { node, asked, comesBack, on, paid, ended };
};

/** Runs a test for each request that a payment makes, whether that one arrives or not. */
const atEach = (
  test: (leftAt: number, arrives: boolean) => Effect.Effect<boolean, unknown>,
): Effect.Effect<void, unknown> =>
  Effect.gen(function* () {
    for (const arrives of [true, false]) {
      let leftAt = 0;
      while (yield* test(leftAt, arrives)) leftAt++;
      assert.isAbove(leftAt, 2, "it was stopped nowhere");
    }
  });

/** Each nonce has one payment: another one only where the first never arrived. */
const assertApart = (node: ReturnType<typeof MockPool.make>, arrives: boolean) => {
  const hashes = new Map<number, Set<string>>();
  for (const raw of node.sends) {
    const { nonce = 0 } = parseTransaction(raw);
    hashes.set(nonce, (hashes.get(nonce) ?? new Set()).add(keccak256(raw)));
  }
  if (arrives) for (const at of hashes.values()) assert.strictEqual(at.size, 1);
};

describe("a send that its server stopped", () => {
  const send = (call: Call.Encoded) => Tx.send(call, { fields });

  it.effect("holds no later one, wherever it was, and does nothing when its answer comes", () =>
    atEach((leftAt, arrives) => {
      const { node, asked, comesBack, on, paid, ended } = server(leftAt, arrives);
      return on(
        Effect.gen(function* () {
          yield* cut(send(forBob));
          if (asked.length <= leftAt) return false;
          assert.strictEqual((yield* ended(send(forCarol)))._tag, "Success");
          const sends = node.sends.length;
          yield* Deferred.succeed(comesBack, undefined);
          yield* TestClock.adjust("1 minute");
          node.mine();
          assertApart(node, arrives);
          assert.strictEqual(paid().filter((to) => to === carol.address.toLowerCase()).length, 1);
          assert.isAtMost(paid().filter((to) => to === bob.address.toLowerCase()).length, 1);
          // what was stopped once it had its nonce sends nothing any more
          if (asked[leftAt] === "eth_sendRawTransaction" && !arrives) {
            assert.lengthOf(node.sends, sends);
          }
          return true;
        }).pipe(Effect.provide(Signer.privateKey(keyOf(alice)))),
      );
    }),
  );

  it.effect("is paid once when its visitor comes back with the same key", () =>
    atEach((leftAt, arrives) => {
      const { node, asked, comesBack, on, paid, ended } = server(leftAt, arrives);
      const once = Tx.sendOnce(forBob, { key: "invoice-7", fields });
      return on(
        Effect.gen(function* () {
          yield* cut(once);
          if (asked.length <= leftAt) return false;
          let last = yield* ended(once);
          for (let again = 0; again < 2 && last._tag === "Failure"; again++)
            last = yield* ended(once);
          assert.strictEqual(last._tag, "Success");
          yield* Deferred.succeed(comesBack, undefined);
          yield* TestClock.adjust("1 minute");
          node.mine();
          assert.lengthOf(paid(), 1);
          assert.strictEqual(new Set(node.sends).size, 1);
          return true;
        }).pipe(Effect.provide([Signer.privateKey(keyOf(alice)), table().Table])),
      );
    }),
  );

  it.effect("sends nothing once it is signed after all: its nonce is another one's", () => {
    const { node, on, paid, ended } = server();
    const signature = Deferred.makeUnsafe<void>();
    let signs = 0;
    const Kms = signing(
      Effect.suspend(() => (++signs === 1 ? Deferred.await(signature) : Effect.void)),
    );
    return on(
      Effect.gen(function* () {
        const stopped = yield* cut(send(forBob));
        assert.strictEqual(signs, 1);
        assert.strictEqual((yield* ended(send(forCarol)))._tag, "Success");
        yield* Deferred.succeed(signature, undefined);
        yield* TestClock.adjust("1 minute");
        assert.lengthOf(node.sends, 1);
        assert.deepStrictEqual(paid(), [carol.address.toLowerCase() as never]);
        assert.isTrue(stopped.pollUnsafe()?._tag === "Failure");
      }).pipe(Effect.provide(Kms)),
    );
  });

  it.effect("keeps its turn when it is only slow: a person who is asked to sign", () => {
    const { node, on, paid } = server();
    const Person = signing(Effect.sleep("20 minutes"));
    return on(
      Effect.gen(function* () {
        const both = yield* Effect.forEach([forBob, forCarol], (call) =>
          Effect.forkChild(send(call)),
        );
        for (let minute = 0; minute < 41; minute++) {
          yield* TestClock.adjust("1 minute");
          node.mine();
        }
        const receipts = yield* Effect.forEach(both, Fiber.join);
        assert.lengthOf(receipts, 2);
        assert.lengthOf(paid(), 2);
        assertApart(node, true);
      }).pipe(Effect.provide(Person)),
    );
  });

  it.effect("gives its nonce to the next one, with several on their way at once", () => {
    const { node, on, paid, ended } = server();
    const nonces = Signer.Nonces.pipelined({ inFlight: 4, gap: "leave" });
    let signs = 0;
    const Kms = signing(
      Effect.suspend(() => (++signs === 1 ? Effect.never : Effect.void)),
      { nonces },
    );
    return on(
      Effect.gen(function* () {
        yield* cut(send(forBob));
        // it waits behind the nonce of the one that was stopped, and finds that out
        const behind = yield* Effect.forkChild(send(forCarol));
        yield* TestClock.adjust("10 seconds");
        assert.lengthOf(node.sends, 1);
        assert.strictEqual((yield* ended(send(forBob)))._tag, "Success");
        yield* Fiber.join(behind);
        assert.lengthOf(paid(), 2);
        assertApart(node, true);
      }).pipe(Effect.provide(Kms)),
    );
  });

  it.effect("holds no nonce that it was filling, with an empty transaction, when it ended", () => {
    const { node, asked, on, paid, ended } = server();
    const nonces = Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" });
    const signature = Deferred.makeUnsafe<void>();
    let signs = 0;
    const Kms = signing(
      Effect.suspend(() => (++signs === 1 ? Deferred.await(signature) : Effect.void)),
      { nonces },
    );
    return on(
      Effect.gen(function* () {
        const refused = yield* cut(Effect.exit(send(forBob)));
        const above = yield* Effect.forkChild(send(forCarol));
        while (node.sends.length === 0) yield* Effect.yieldNow;
        // the first one is refused, and is the last on its way: it fills its nonce, and is stopped
        node.state.fates = ["insufficient funds for gas * price + value"];
        yield* Deferred.succeed(signature, undefined);
        while (!asked.includes("eth_getBlockByNumber")) yield* Effect.yieldNow;
        for (let turn = 0; turn < 100; turn++) yield* Effect.yieldNow;
        assert.isUndefined(refused.pollUnsafe());
        // the next one goes above it, and finds that out. The one after it takes the nonce
        const next = yield* Effect.forkChild(send(forCarol));
        yield* TestClock.adjust("10 seconds");
        assert.lengthOf(paid(), 0);
        assert.strictEqual((yield* ended(send(forCarol)))._tag, "Success");
        yield* node.until(next, 40);
        yield* Fiber.join(next);
        yield* Fiber.join(above);
        assert.lengthOf(
          paid().filter((to) => to === carol.address.toLowerCase()),
          3,
        );
        assertApart(node, false);
      }).pipe(Effect.provide(Kms)),
    );
  });
});

describe("what a server stopped before its answer came", () => {
  it.effect("is asked again at the same head by the waits that shared it", () =>
    Effect.gen(function* () {
      const { provide } = MockPool.make();
      const head = MockChain.make({ length: 3 }).at();
      let asks = 0;
      const ask = once(
        head,
        "count",
        Effect.suspend(() => (++asks === 1 ? Effect.never : Effect.succeed(asks))),
      );
      yield* Effect.gen(function* () {
        yield* cut(ask);
        assert.strictEqual(asks, 1);
        const waits = yield* Effect.forEach([1, 2], () => Effect.forkChild(ask));
        yield* TestClock.adjust("4 seconds");
        assert.strictEqual(asks, 1);
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(yield* Effect.forEach(waits, Fiber.join), [2, 2]);
        // and is kept, as any other
        assert.strictEqual(yield* ask, 2);
      }).pipe(provide);
    }),
  );

  it.effect("is looked for again, once the time of a look is over", () =>
    Effect.gen(function* () {
      let asks = 0;
      const node = Transport.Transport.of({
        request: () => Effect.suspend(() => (++asks === 1 ? Effect.never : Effect.succeed("0x0"))),
      });
      yield* Effect.gen(function* () {
        const counter = yield* Counter.of(alice.address, ANVIL);
        yield* cut(look(counter));
        const quick = yield* Effect.forkChild(quiet(counter));
        yield* TestClock.adjust("10 seconds");
        assert.isDefined(quick.pollUnsafe(), "a send waits for a look that never ends");
        yield* look(counter);
        assert.isAbove(asks, 1);
      }).pipe(Effect.provideService(Transport.Transport, node));
    }),
  );

  it.effect("takes no count back, when it comes after a later one", () =>
    Effect.gen(function* () {
      const late = Deferred.makeUnsafe<void>();
      let asks = 0;
      const node = Transport.Transport.of({
        request: () =>
          Effect.suspend(() =>
            ++asks === 1 ? Effect.as(Deferred.await(late), "0x1") : Effect.succeed("0x5"),
          ),
      });
      yield* Effect.gen(function* () {
        const counter = yield* Counter.of(alice.address, ANVIL);
        const first = yield* Effect.forkChild(Counter.read(counter), { startImmediately: true });
        yield* Counter.read(counter);
        assert.strictEqual(counter.next, 5);
        yield* Deferred.succeed(late, undefined);
        yield* Fiber.join(first);
        assert.strictEqual(counter.next, 5, "somebody else has the nonces from 1 to 4");
      }).pipe(Effect.provideService(Transport.Transport, node));
    }),
  );
});
