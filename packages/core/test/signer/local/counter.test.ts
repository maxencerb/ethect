import { assert, describe, it } from "@effect/vitest";
import { Deferred, type Duration, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { type Hash, Signer, Transport } from "../../../src/index.ts";
import * as Counter from "../../../src/signer/local/counter.ts";
import { Held } from "../../../src/signer/local/deliver.ts";
import { Filler } from "../../../src/signer/local/nonces.ts";
import { alice } from "./kit.ts";

/** The counter of alice, on a node where they are at 5. It has what it is asked for, or `shows` nothing. */
const five = <A, E>(
  test: (counter: Counter.Counter) => Effect.Effect<A, E, Transport.Transport>,
  node: { readonly shows: boolean } = { shows: true },
) =>
  Effect.flatMap(Counter.of(alice.address, 1), test).pipe(
    Effect.provideService(
      Transport.Transport,
      Transport.Transport.of({
        request: (method) =>
          Effect.succeed(method === "eth_getTransactionByHash" && !node.shows ? null : "0x5"),
      }),
    ),
  );

/** A send takes its nonces once the count is read, when the counter is in doubt. */
const take = (counter: Counter.Counter, count?: number) =>
  Effect.map(Counter.settle(counter), () => Counter.take(counter, count));

const hashOf = (byte: string) => `0x${byte.repeat(32)}` as Hash.Hash;

/** A node accepts a transaction that takes `count` nonces. */
const sends = (counter: Counter.Counter, nonce: number, count = 1, hash = hashOf("aa")) =>
  Counter.at(counter, nonce, () => Effect.succeed({ hash, raw: undefined, isTaken: false }), count);

/** The same, and its send is over. */
const accepted = (counter: Counter.Counter, nonce: number, count = 1, hash = hashOf("aa")) =>
  Effect.tap(sends(counter, nonce, count, hash), () =>
    Effect.sync(() => Counter.used(counter, nonce, count)),
  );

/** What a node was given, and has not said that it took. */
const signed = { hash: hashOf("dd"), raw: "0x", at: Number.NEGATIVE_INFINITY } as const;

/** Sends something with one of the functions of the counter. */
type Sends = (
  sending: Counter.Sending<typeof signed, string, never>,
) => Effect.Effect<unknown, string>;

/** A send that is on its way: what makes the node refuse it, or accept it. */
const onItsWay = Effect.fnUntraced(function* (send: Sends) {
  const answer = yield* Deferred.make<typeof signed, string>();
  const sent = yield* Effect.forkChild(Effect.exit(send(() => Deferred.await(answer))));
  yield* Effect.yieldNow;
  return {
    refuse: Effect.andThen(Deferred.fail(answer, "not signed"), Fiber.join(sent)),
    accept: Effect.andThen(Deferred.succeed(answer, signed), Fiber.join(sent)),
  };
});

/** A send that is cut once it left, and what happens in between. */
const cut = Effect.fnUntraced(function* (send: Sends, meanwhile = () => {}) {
  const leaving: Counter.Sending<never, never, never> = (leaves) =>
    Effect.andThen(
      Effect.sync(() => leaves(signed)),
      Effect.never,
    );
  const sent = yield* Effect.forkChild(send(leaving));
  yield* Effect.yieldNow;
  meanwhile();
  yield* Fiber.interrupt(sent);
});

/** The nonces of what is kept, with those of its authorizations. */
const kept = ({ sent }: Counter.Counter) =>
  [...sent]
    .flatMap(([nonce, { count }]) => Array.from({ length: count }, (_, after) => nonce + after))
    .sort((a, b) => a - b);

describe("the nonces of a transaction that authorizes", () => {
  it.effect(
    "are not those a program chose for a send of its own, and what is passed over is next",
    () =>
      five((counter) =>
        Effect.gen(function* () {
          yield* Counter.settle(counter);
          yield* onItsWay((sending) => Counter.at(counter, 6, sending));
          assert.strictEqual(yield* Counter.peek(counter, 2), 7);
          assert.deepStrictEqual([yield* take(counter, 2), yield* take(counter)], [7, 5]);
          assert.strictEqual(yield* take(counter), 9);
        }),
      ),
  );

  it.effect("are given to what replaces it, whatever the program sent at the second", () =>
    five((counter) =>
      Effect.gen(function* () {
        const content = hashOf("cc");
        const sending = () =>
          Effect.succeed({ hash: hashOf("bb"), raw: undefined, isTaken: false, content });
        const instead = Counter.instead(counter, 5, [content], sending, 2);
        yield* take(counter, 2);
        yield* Counter.at(counter, 5, sending, 2);
        assert.isDefined(yield* instead);
        assert.deepStrictEqual(kept(counter), [5, 6]);
        yield* accepted(counter, 6, 1, hashOf("66"));
        assert.isDefined(yield* instead);
        assert.deepStrictEqual(Counter.hashesAt(counter, 6), [hashOf("66")]);
        assert.strictEqual(yield* take(counter), 7);
      }),
    ),
  );

  it.effect("are not given to more fees when another transaction has one of them", () =>
    five((counter) =>
      Effect.gen(function* () {
        const content = hashOf("cc");
        const pays = () =>
          Effect.succeed({ hash: hashOf("bb"), raw: undefined, isTaken: false, content });
        // two payments that do the same: the second is no part of the first
        yield* Counter.at(counter, 5, pays);
        yield* Counter.at(counter, 6, pays);
        assert.isUndefined(yield* Counter.instead(counter, 5, [content], pays, 2));
        // and one that authorizes at 8 already
        yield* accepted(counter, 6, 3);
        yield* Counter.at(counter, 7, pays);
        assert.isUndefined(yield* Counter.instead(counter, 7, [content], pays, 2));
        assert.isDefined(yield* Counter.instead(counter, 7, [content], pays));
      }),
    ),
  );

  it.effect("are two in a row, and the first is given", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter, 2), 5);
        assert.strictEqual(yield* take(counter), 7);
        assert.strictEqual(yield* take(counter, 3), 8);
        assert.strictEqual(yield* take(counter), 11);
      }),
    ),
  );

  it.effect("are given back together, and taken by one or by two", () =>
    five((counter) =>
      Effect.gen(function* () {
        const first = yield* take(counter, 2);
        yield* take(counter);
        Counter.release(counter, first, 2);
        assert.strictEqual(yield* take(counter, 2), 5);
        Counter.release(counter, first, 2);
        assert.deepStrictEqual(
          [yield* take(counter), yield* take(counter), yield* take(counter)],
          [5, 6, 8],
        );
      }),
    ),
  );

  it.effect("are not taken over a hole that holds one alone", () =>
    five((counter) =>
      Effect.gen(function* () {
        const first = yield* take(counter);
        const second = yield* take(counter);
        Counter.release(counter, first);
        // 5 is free, and 6 is not: the two are past everything
        assert.strictEqual(yield* take(counter, 2), 7);
        assert.strictEqual(yield* take(counter), 5);
        // the last hole and the first never handed out are in a row
        Counter.release(counter, 8);
        assert.strictEqual(yield* take(counter, 2), 8);
        assert.strictEqual(yield* take(counter), 10);
        assert.strictEqual(second, 6);
      }),
    ),
  );

  it.effect("accepted at a nonce that was set: the counter is past both", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* accepted(counter, 6, 2);
        assert.strictEqual(yield* take(counter), 8);
      }),
    ),
  );

  it.effect("replaced by one that authorizes nothing: the second is free again", () =>
    five((counter) =>
      Effect.gen(function* () {
        const nonce = yield* take(counter, 2);
        yield* accepted(counter, nonce, 2);
        // the same with more fees: nothing is given back
        yield* accepted(counter, nonce, 2);
        assert.strictEqual(yield* Counter.peek(counter), 7);
        yield* accepted(counter, nonce);
        assert.strictEqual(yield* Counter.peek(counter), 6);
        // and given back once
        yield* accepted(counter, nonce);
        assert.strictEqual(yield* take(counter), 6);
        assert.strictEqual(yield* take(counter), 7);
      }),
    ),
  );

  it.effect("are nobody else's while one that authorizes nothing is on its way in its place", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        const { refuse } = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        Counter.doubt(counter);
        assert.strictEqual(yield* take(counter), 7);
        yield* refuse;
        assert.deepStrictEqual([kept(counter), counter.holes], [[5, 6], []]);
      }),
    ),
  );

  it.effect(
    "replaced by one that authorizes nothing: what was cut at the second is asked for",
    () =>
      five(
        (counter) =>
          Effect.gen(function* () {
            yield* cut((sending) => Counter.at(counter, 6, sending));
            // the count is read while one that authorizes at 6 is on its way: nobody asks for the other
            const sent = { hash: hashOf("aa"), raw: undefined, isTaken: false } as const;
            yield* Counter.at(counter, 5, () => Effect.as(Counter.settle(counter), sent), 2);
            assert.isFalse(Counter.inDoubt(counter));
            yield* accepted(counter, 5, 1, hashOf("bb"));
            yield* TestClock.adjust("4 seconds");
            assert.strictEqual(yield* take(counter), 6);
          }),
        { shows: false },
      ),
  );

  it.effect("are all kept: the first of two is replaced, and gives its second nonce back", () =>
    five((counter) =>
      Effect.gen(function* () {
        for (const nonce of [5, 7]) {
          assert.strictEqual(yield* take(counter, 2), nonce);
          yield* accepted(counter, nonce, 2);
        }
        yield* accepted(counter, 5);
        assert.deepStrictEqual(yield* Counter.gaps(counter), [6]);
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [6, 9]);
      }),
    ),
  );

  it.effect("replaced by one that authorizes less: those past its own are free again", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter, 4), 5);
        yield* accepted(counter, 5, 4);
        yield* accepted(counter, 5, 2);
        assert.deepStrictEqual(
          [yield* take(counter), yield* take(counter), yield* take(counter)],
          [7, 8, 9],
        );
      }),
    ),
  );

  it.effect(
    "are on their way until the account is past them, and only then is a node asked",
    () => {
      let mined = 5;
      const asked: Array<unknown> = [];
      const node = Transport.Transport.of({
        request: (_method, params) => {
          asked.push((params as ReadonlyArray<unknown>)[1]);
          return Effect.succeed(`0x${mined.toString(16)}`);
        },
      });
      return Effect.gen(function* () {
        const counter = yield* Counter.of(alice.address, 1);
        assert.isFalse(yield* Counter.delegates(counter));
        assert.deepStrictEqual(asked, []);
        yield* accepted(counter, 5, 2);
        assert.isTrue(yield* Counter.delegates(counter));
        // the transaction is mined, and the authorization was passed over
        mined = 6;
        assert.isTrue(yield* Counter.delegates(counter));
        mined = 7;
        assert.isFalse(yield* Counter.delegates(counter));
        assert.isFalse(yield* Counter.delegates(counter));
        assert.deepStrictEqual(asked, ["latest", "latest", "latest"]);
      }).pipe(Effect.provideService(Transport.Transport, node));
    },
  );

  it.effect("are on their way too when its send was cut", () => {
    let mined = 5;
    const node = Transport.Transport.of({ request: () => Effect.succeed(`0x${mined}`) });
    return Effect.gen(function* () {
      const counter = yield* Counter.of(alice.address, 1);
      yield* cut((sending) => Counter.at(counter, 5, sending, 2));
      assert.isTrue(yield* Counter.delegates(counter));
      mined = 7;
      assert.isFalse(yield* Counter.delegates(counter));
    }).pipe(Effect.provideService(Transport.Transport, node));
  });

  it.effect("are free from what is mined on, when it was cut and the node counts late", () =>
    five(
      (counter) =>
        Effect.gen(function* () {
          yield* cut((sending) => Counter.at(counter, 5, sending, 3));
          // a wait saw something else mined at 5, and the node asked next still counts 5
          Counter.mined(counter, 5);
          yield* TestClock.adjust("4 seconds");
          assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [6, 7]);
        }),
      { shows: false },
    ),
  );

  it.effect("are used by its authorizations once it is mined, and not only its own", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        assert.strictEqual(Counter.over(counter, { hash: hashOf("aa"), became: "mined" }), 5);
        assert.deepStrictEqual([kept(counter), counter.floor], [[5, 6], 7]);
        assert.strictEqual(yield* take(counter), 7);
      }),
    ),
  );

  it.effect("are given back when a reorg took it out, and something else is sent at its own", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.deepStrictEqual([yield* take(counter, 2), yield* take(counter)], [5, 7]);
        yield* accepted(counter, 5, 2);
        yield* accepted(counter, 7, 1, hashOf("77"));
        Counter.over(counter, { hash: hashOf("77"), became: "mined" });
        // the node takes one at 5: nothing is mined there any more, nor above it
        yield* accepted(counter, 5, 1, hashOf("bb"));
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [6, 8]);
      }),
    ),
  );

  it.effect("are both given back when a reorg took it out, and nobody has it any more", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.deepStrictEqual([yield* take(counter, 2), yield* take(counter)], [5, 7]);
        yield* accepted(counter, 5, 2);
        yield* accepted(counter, 7, 1, hashOf("77"));
        Counter.over(counter, { hash: hashOf("77"), became: "mined" });
        Counter.over(counter, { hash: hashOf("aa"), became: "lost" });
        assert.deepStrictEqual(
          [yield* take(counter), yield* take(counter), yield* take(counter)],
          [5, 6, 8],
        );
      }),
    ),
  );

  it.effect("are given back when nobody knows what became of it", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        Counter.over(counter, { hash: hashOf("aa"), became: "lost" });
        assert.deepStrictEqual([kept(counter), counter.holes], [[], [5, 6]]);
      }),
    ),
  );

  it.effect("are given back too when what is lost is one that its wait did not see replaced", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        Counter.over(counter, { hash: hashOf("bb"), nonce: 5, became: "lost" });
        assert.deepStrictEqual([kept(counter), counter.holes], [[], [5, 6]]);
      }),
    ),
  );

  it.effect(
    "are given back when it is lost, and then the one on its way to replace it refused",
    () =>
      five((counter) =>
        Effect.gen(function* () {
          const content = hashOf("cc");
          const first = { hash: hashOf("aa"), raw: undefined, isTaken: false, content };
          yield* take(counter, 2);
          yield* Counter.at(counter, 5, () => Effect.succeed(first), 2);
          Counter.used(counter, 5, 2);
          const { refuse } = yield* onItsWay((sending) =>
            Counter.instead(counter, 5, [content], sending, 2),
          );
          Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "lost" });
          yield* refuse;
          assert.deepStrictEqual([kept(counter), counter.holes], [[], [5, 6]]);
          assert.isFalse(yield* Counter.delegates(counter));
          assert.strictEqual(yield* take(counter, 2), 5);
        }),
      ),
  );

  it.effect("stay when one is lost that had the nonce of its authorization before", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        Counter.over(counter, { hash: hashOf("bb"), nonce: 6, became: "lost" });
        assert.deepStrictEqual([kept(counter), counter.holes], [[5, 6], []]);
        assert.strictEqual(yield* take(counter), 7);
      }),
    ),
  );

  it.effect("are given back at the end of its send, when something took its place meanwhile", () =>
    five((counter) =>
      Effect.gen(function* () {
        // a strategy of the program that holds its nonces until the transaction is mined
        assert.strictEqual(yield* take(counter, 2), 5);
        yield* sends(counter, 5, 2);
        yield* sends(counter, 5, 1, hashOf("bb"));
        Counter.used(counter, 5, 2);
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [6, 7]);
      }),
    ),
  );

  it.effect("are not free once a send at its own is cut, and the node may have either", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter, 2);
        // nobody said that the node took it
        yield* Counter.at(counter, 5, () => Effect.succeed({ ...signed, hash: hashOf("aa") }), 2);
        yield* Counter.at(counter, 5, () => Effect.succeed({ ...signed, hash: hashOf("bb") }));
        Counter.used(counter, 5, 2);
        assert.deepStrictEqual(counter.holes, [6]);
        yield* cut((sending) => Counter.at(counter, 5, sending));
        assert.deepStrictEqual(counter.holes, []);
        assert.strictEqual(yield* take(counter), 7);
      }),
    ),
  );

  it.effect("are asked of the node when they come back and were never handed out", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* Counter.settle(counter);
        const { refuse } = yield* onItsWay((sending) => Counter.at(counter, 5, sending, 2));
        assert.strictEqual(yield* take(counter), 7);
        assert.isFalse(Counter.inDoubt(counter));
        yield* refuse;
        assert.isTrue(Counter.inDoubt(counter));
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
      }),
    ),
  );

  it.effect("are asked of the node when it reverted: its authorizations may stand", () => {
    let count = 5;
    const node = Transport.Transport.of({ request: () => Effect.succeed(`0x${count}`) });
    return Effect.gen(function* () {
      for (const [mined, next] of [
        // its own nonce and the one of its authorization
        [7, 7],
        // the authorization was passed over
        [6, 6],
      ] as const) {
        const counter = yield* Counter.of(alice.address, mined);
        count = 5;
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        Counter.over(counter, { hash: hashOf("aa"), became: "outrun" });
        assert.deepStrictEqual(kept(counter), []);
        count = mined;
        assert.strictEqual(yield* take(counter), next);
      }
    }).pipe(Effect.provideService(Transport.Transport, node));
  });

  it.effect("come back with it when the node refuses the one in its place", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        const refusal = () => Effect.fail(new Error("refused"));
        yield* Effect.flip(Counter.at(counter, 5, refusal, 2));
        assert.deepStrictEqual(kept(counter), [5, 6]);
        yield* Effect.flip(Counter.at(counter, 5, refusal));
        assert.deepStrictEqual([kept(counter), counter.holes], [[5, 6], []]);
      }),
    ),
  );
});

describe("what was accepted at the nonce of an authorization, before the one that carries it", () => {
  /** A send has 5 and 6. The program sends something at 6, and then the first one is accepted. */
  const both = Effect.fnUntraced(function* (counter: Counter.Counter) {
    assert.strictEqual(yield* take(counter, 2), 5);
    yield* accepted(counter, 6, 1, hashOf("66"));
    yield* accepted(counter, 5, 2);
    assert.deepStrictEqual(Counter.hashesAt(counter, 6), [hashOf("66")]);
  });

  it.effect("waits there still when something else takes the place of that one", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* both(counter);
        yield* accepted(counter, 5, 1, hashOf("55"));
        assert.deepStrictEqual([kept(counter), counter.holes], [[5, 6], []]);
        assert.deepStrictEqual(Counter.hashesAt(counter, 6), [hashOf("66")]);
        assert.isFalse(Counter.inDoubt(counter));
      }),
    ),
  );

  it.effect("waits there still when another program has the nonce of that one", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* both(counter);
        Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "outrun" });
        assert.deepStrictEqual([counter.floor, counter.holes], [6, []]);
        assert.isTrue(Counter.inDoubt(counter));
      }),
    ),
  );

  it.effect("is a program's own, which has no hash: its nonce is nobody else's", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
        yield* accepted(counter, 5);
        Counter.used(counter, 6);
        yield* accepted(counter, 5, 2, hashOf("bb"));
        yield* accepted(counter, 5, 1, hashOf("cc"));
        assert.strictEqual(yield* take(counter), 7);
      }),
    ),
  );

  it.effect("is what a relay took, and never shows: its nonce is nobody else's", () =>
    five(
      (counter) =>
        Effect.gen(function* () {
          assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
          yield* accepted(counter, 5);
          yield* Counter.at(counter, 6, () =>
            Effect.succeed({ hash: hashOf("66"), raw: undefined, isTaken: true }),
          );
          Counter.used(counter, 6);
          yield* accepted(counter, 5, 2, hashOf("bb"));
          yield* accepted(counter, 5, 1, hashOf("cc"));
          yield* TestClock.adjust("4 seconds");
          assert.strictEqual(yield* take(counter), 7);
        }),
      { shows: false },
    ),
  );

  it.effect("is lost: the authorization still has its nonce", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        yield* accepted(counter, 6, 1, hashOf("66"));
        Counter.over(counter, { hash: hashOf("66"), nonce: 6, became: "lost" });
        assert.strictEqual(yield* take(counter), 7);
      }),
    ),
  );

  it.effect("is over once that one is mined", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* both(counter);
        Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "mined" });
        assert.deepStrictEqual([counter.floor, counter.cut], [7, []]);
      }),
    ),
  );
});

describe("what a node may have at a nonce, once something else is sent there", () => {
  const first = { hash: hashOf("aa"), raw: "0x" } as const;

  it.effect("is the new one alone, when the node said that it took the first one", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* Counter.at(counter, 5, () => Effect.succeed({ ...first, at: 0 }));
        yield* accepted(counter, 5, 1, hashOf("bb"));
        assert.deepStrictEqual(Counter.hashesAt(counter, 5), [hashOf("bb")]);
      }),
    ),
  );

  it.effect("is either one, when nobody said that", () =>
    five((counter) =>
      Effect.gen(function* () {
        const at = Number.NEGATIVE_INFINITY;
        yield* Counter.at(counter, 5, () => Effect.succeed({ ...first, at }));
        yield* accepted(counter, 5, 1, hashOf("bb"));
        assert.deepStrictEqual(Counter.hashesAt(counter, 5), [hashOf("aa"), hashOf("bb")]);
      }),
    ),
  );

  it.effect("is either one too, when a relay did not say that it took the first one", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* accepted(counter, 5);
        yield* accepted(counter, 5, 1, hashOf("bb"));
        assert.deepStrictEqual(Counter.hashesAt(counter, 5), [hashOf("aa"), hashOf("bb")]);
      }),
    ),
  );

  it.effect("is not what a relay took: that one keeps its nonce when the other is cut", () =>
    five(
      (counter) =>
        Effect.gen(function* () {
          assert.strictEqual(yield* take(counter), 5);
          yield* Counter.at(counter, 5, () =>
            Effect.succeed({ hash: hashOf("aa"), raw: undefined, isTaken: true }),
          );
          Counter.used(counter, 5);
          yield* cut((sending) => Counter.at(counter, 5, sending));
          yield* TestClock.adjust("4 seconds");
          assert.strictEqual(yield* take(counter), 6);
        }),
      { shows: false },
    ),
  );
});

describe("two sends at once", () => {
  it.effect("read the count once", () => {
    let asked = 0;
    const count = Effect.sync(() => {
      asked++;
      return "0x5";
    });
    const node = Transport.Transport.of({ request: () => Effect.delay(count, "1 second") });
    return Effect.gen(function* () {
      const counter = yield* Counter.of(alice.address, 1);
      const both = Effect.all([take(counter), take(counter)], { concurrency: "unbounded" });
      const taking = yield* Effect.forkChild(both);
      yield* TestClock.adjust("5 seconds");
      assert.deepStrictEqual(yield* Fiber.join(taking), [5, 6]);
      assert.strictEqual(asked, 1);
    }).pipe(Effect.provideService(Transport.Transport, node));
  });

  it.effect("one takes the two nonces that the other fills and has: neither waits for ever", () =>
    five((counter) =>
      Effect.gen(function* () {
        const accepts = () => Effect.succeed(signed);
        // it has the second, and the node takes it once something is at the first
        const above = yield* Effect.forkChild(
          Counter.at(counter, 6, () =>
            Effect.sleep("1 second").pipe(
              Effect.andThen(Counter.inHole(counter, 5, accepts)),
              Effect.as(signed),
            ),
          ),
        );
        yield* Effect.yieldNow;
        const both = yield* Effect.forkChild(Counter.at(counter, 5, accepts, 2));
        yield* TestClock.adjust("2 seconds");
        assert.isDefined(above.pollUnsafe());
        assert.isDefined(both.pollUnsafe());
      }),
    ),
  );

  it.effect("the node holds one back until the nonces below are used: those are filled alone", () =>
    five(() =>
      Effect.gen(function* () {
        const filled: Array<number> = [];
        const { use } = Signer.Nonces.pipelined({ inFlight: 3, gap: "fill" });
        const sends = <A, E, R>(ending: Effect.Effect<A, E, R>, after: Duration.Input) =>
          Effect.exit(use(alice.address, 1, 1, () => Effect.delay(ending, after)));
        const refused = sends(Effect.fail("not signed"), "1 second");
        const all = [refused, sends(Effect.flatten(Held), "2 seconds"), refused];
        const sending = yield* Effect.forkChild(
          Effect.all(all, { concurrency: "unbounded" }).pipe(
            Effect.provideService(Filler, (nonce) => Effect.sync(() => filled.push(nonce))),
          ),
        );
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(sending);
        assert.deepStrictEqual(filled, [5]);
      }),
    ),
  );
});

describe("what is known to be mined", () => {
  const content = hashOf("cc");

  it.effect("has every nonce below it: the next send takes the one after it", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        Counter.mined(counter, 9);
        assert.strictEqual(yield* take(counter), 10);
      }),
    ),
  );

  it.effect("is not so any more when it is lost, whatever is on its way there", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* accepted(counter, 5);
        const over = { hash: hashOf("aa"), nonce: 5 };
        Counter.over(counter, { ...over, became: "mined" });
        const other = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        Counter.over(counter, { ...over, became: "lost" });
        yield* other.refuse;
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
      }),
    ),
  );

  it.effect("stays so when the answer for a nonce below comes later: `Tx.sync` has both", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
        const { accept } = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        yield* accepted(counter, 6, 1, hashOf("66"));
        Counter.over(counter, { hash: hashOf("66"), nonce: 6, became: "mined" });
        yield* accept;
        assert.deepStrictEqual([counter.floor, kept(counter)], [7, [5, 6]]);
        assert.isFalse(Counter.inDoubt(counter));
      }),
    ),
  );

  it.effect("stays so when a reorg took both back before, and the one above is mined again", () =>
    five((counter) =>
      Effect.gen(function* () {
        Counter.mined(counter, 6);
        const { accept } = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        yield* accepted(counter, 6, 1, hashOf("66"));
        assert.strictEqual(counter.floor, 6);
        Counter.over(counter, { hash: hashOf("66"), nonce: 6, became: "mined" });
        yield* accept;
        assert.deepStrictEqual([counter.floor, kept(counter)], [7, [5, 6]]);
      }),
    ),
  );

  it.effect("is what is mined since, when the node takes one below what was mined before", () =>
    five((counter) =>
      Effect.gen(function* () {
        Counter.mined(counter, 9);
        const { accept } = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        for (const nonce of [7, 6]) Counter.mined(counter, nonce);
        yield* accept;
        assert.deepStrictEqual([counter.floor, counter.going.size], [8, 0]);
      }),
    ),
  );

  it.effect("stays so when more fees for it are cut once it is mined", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* Counter.at(counter, 5, () => Effect.succeed({ ...signed, content }));
        yield* cut(
          (sending) => Counter.instead(counter, 5, [content], sending),
          () => Counter.over(counter, { hash: signed.hash, nonce: 5, became: "mined" }),
        );
        assert.strictEqual(counter.floor, 6);
      }),
    ),
  );

  it.effect("is not so any more when the node takes one below it: the chain went back", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* accepted(counter, 5);
        Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "mined" });
        yield* accepted(counter, 5, 1, hashOf("bb"));
        assert.strictEqual(counter.floor, 5);
        assert.isTrue(Counter.inDoubt(counter));
      }),
    ),
  );

  it.effect("is one that authorizes, and more fees for it were cut: it took its nonces", () =>
    five((counter) =>
      Effect.gen(function* () {
        const first = { ...signed, hash: hashOf("aa"), content };
        yield* take(counter, 2);
        yield* Counter.at(counter, 5, () => Effect.succeed(first), 2);
        yield* cut((sending) => Counter.instead(counter, 5, [content], sending));
        Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "mined" });
        assert.strictEqual(counter.floor, 7);
        // nor is the other one sent again after a reorg: it may be a cancellation
        assert.deepStrictEqual(kept(counter), []);
      }),
    ),
  );

  it.effect("is one that authorizes, and was cut itself: it took its nonces", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* Counter.at(counter, 5, () => Effect.succeed({ ...signed, hash: hashOf("aa") }));
        yield* cut((sending) => Counter.at(counter, 5, sending, 2));
        Counter.over(counter, {
          hash: hashOf("aa"),
          nonce: 5,
          became: "outrun",
          by: signed.hash,
        });
        assert.deepStrictEqual([counter.floor, counter.cut], [7, []]);
      }),
    ),
  );
});

describe("a nonce that a send has, while the program sends something else there", () => {
  const content = hashOf("cc");
  /** What the program sends at 5, which another send has: accepted. */
  const chosen = (counter: Counter.Counter) =>
    Counter.at(counter, 5, () =>
      Effect.succeed({ hash: hashOf("aa"), raw: undefined, isTaken: false, content }),
    );

  it.effect("ends without it, and more fees for the other one are refused: that one stays", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* chosen(counter);
        const { refuse } = yield* onItsWay((sending) =>
          Counter.instead(counter, 5, [content], sending),
        );
        Counter.release(counter, 5);
        assert.deepStrictEqual(counter.holes, []);
        yield* refuse;
        assert.deepStrictEqual([kept(counter), counter.holes], [[5], []]);
        assert.strictEqual(yield* take(counter), 6);
      }),
    ),
  );

  it.effect("ends without it, and then the other one is refused: it is given back", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter, 2), 5);
        const { refuse } = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        Counter.release(counter, 5, 2);
        assert.deepStrictEqual(counter.holes, [6]);
        yield* refuse;
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
      }),
    ),
  );

  it.effect(
    "ends with something of the program's own there, and then the other one is refused",
    () => {
      let count = 5;
      const node = Transport.Transport.of({ request: () => Effect.succeed(`0x${count}`) });
      return Effect.gen(function* () {
        const counter = yield* Counter.of(alice.address, 1);
        assert.strictEqual(yield* take(counter), 5);
        const { refuse } = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        count = 6;
        Counter.used(counter, 5);
        yield* refuse;
        assert.strictEqual(yield* take(counter), 6);
      }).pipe(Effect.provideService(Transport.Transport, node));
    },
  );

  it.effect("the other one is refused: nobody else is given it, whatever the node counts", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* Effect.flip(Counter.at(counter, 5, () => Effect.fail("refused")));
        Counter.doubt(counter);
        assert.strictEqual(yield* take(counter), 6);
        Counter.release(counter, 5);
        assert.strictEqual(yield* take(counter), 5);
      }),
    ),
  );
});

describe("a nonce whose send a program ends well", () => {
  /** What became of what was sent there from here. The program may have sent something itself since. */
  const fates = {
    "nothing was sent from here": () => Effect.void,
    "what was sent there is refused": (counter: Counter.Counter) =>
      Effect.exit(Counter.at(counter, 5, () => Effect.fail("not signed"))),
    "what was to be sent there is cut before it leaves": (counter: Counter.Counter) =>
      Effect.gen(function* () {
        const sending = yield* Effect.forkChild(Counter.at(counter, 5, () => Effect.never));
        yield* Effect.yieldNow;
        yield* Fiber.interrupt(sending);
      }),
    "what was sent there is cut, and never arrives": (counter: Counter.Counter) =>
      cut((sending) => Counter.at(counter, 5, sending)),
  };

  for (const [what, sending] of Object.entries(fates)) {
    it.effect(`${what}: it is used, for all this signer knows`, () =>
      five(
        (counter) =>
          Effect.gen(function* () {
            assert.strictEqual(yield* take(counter), 5);
            yield* sending(counter);
            Counter.used(counter, 5);
            yield* TestClock.adjust("4 seconds");
            Counter.doubt(counter);
            assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [6, 7]);
          }),
        { shows: false },
      ),
    );
  }

  for (const [what, shows] of [
    ["has it: both are used", true],
    ["does not: the second is free", false],
  ] as const) {
    it.effect(`one that takes two is cut there, and the node ${what}`, () =>
      five(
        (counter) =>
          Effect.gen(function* () {
            assert.strictEqual(yield* take(counter), 5);
            yield* cut((sending) => Counter.at(counter, 5, sending, 2));
            Counter.used(counter, 5);
            yield* TestClock.adjust("4 seconds");
            assert.strictEqual(yield* take(counter), shows ? 7 : 6);
          }),
        { shows },
      ),
    );
  }

  it.effect("what the node took there is lost since: it is the next one's", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* sends(counter, 5);
        Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "lost", by: undefined });
        Counter.used(counter, 5);
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
      }),
    ),
  );

  const raises = {
    "are refused: that one is kept": [
      (raise: Sends) => Effect.exit(raise(() => Effect.fail("underpriced"))),
      hashOf("aa"),
    ],
    "are cut: those are kept in its place": [cut, signed.hash],
  } as const;
  for (const [what, [raising, stays]] of Object.entries(raises)) {
    it.effect(`more fees for what the node took there ${what}`, () =>
      five((counter) =>
        Effect.gen(function* () {
          const content = hashOf("cc");
          assert.strictEqual(yield* take(counter), 5);
          yield* Counter.at(counter, 5, () =>
            Effect.succeed({ hash: hashOf("aa"), raw: undefined, isTaken: false, content }),
          );
          yield* raising((sending) => Counter.instead(counter, 5, [content], sending));
          assert.isFalse(Counter.isUnsent(counter, 5));
          Counter.used(counter, 5);
          assert.strictEqual(counter.sent.get(5)?.hash, stays);
          assert.strictEqual(yield* take(counter), 6);
        }),
      ),
    );
  }
});

describe("a nonce that this signer never had", () => {
  it.effect("is not the next one's when the node refuses something there", () =>
    five((counter) =>
      Effect.gen(function* () {
        // another program sent at 5 and 6, and the node does not count what waits
        yield* accepted(counter, 7);
        yield* Effect.exit(Counter.at(counter, 6, () => Effect.fail("underpriced")));
        assert.strictEqual(yield* take(counter), 8);
      }),
    ),
  );
});

describe("a send that was cut, and the node does not show it", () => {
  it.effect("something is refused at its nonce by then: the node is asked again", () => {
    const node = { shows: false };
    return five(
      (counter) =>
        Effect.gen(function* () {
          yield* take(counter);
          yield* cut((sending) => Counter.at(counter, 5, sending));
          Counter.release(counter, 5);
          const next = yield* Effect.forkChild(take(counter));
          yield* TestClock.adjust("1 second");
          const { refuse } = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
          yield* TestClock.adjust("2 seconds");
          assert.strictEqual(yield* Fiber.join(next), 6);
          // it arrived late, and that is why the other one is refused
          node.shows = true;
          yield* refuse;
          assert.strictEqual(yield* take(counter), 7);
        }),
      node,
    );
  });
});

describe("a send that was cut below what is mined", () => {
  it.effect("is not asked for, on a node that is behind: the next send does not wait", () =>
    five(
      (counter) =>
        Effect.gen(function* () {
          Counter.mined(counter, 6);
          yield* cut((sending) => Counter.at(counter, 6, sending));
          assert.strictEqual(yield* take(counter), 7);
        }),
      { shows: false },
    ),
  );
});

describe("what a wait hears of a transaction that is lost", () => {
  it.effect("that a send has its nonce now, until that send is over", () =>
    five((counter) =>
      Effect.gen(function* () {
        const lost = { hash: hashOf("aa"), nonce: 5 };
        const word = () => Counter.word(counter, lost, 0);
        yield* accepted(counter, 5);
        Counter.over(counter, { ...lost, became: "lost", by: undefined });
        assert.isUndefined(word());
        assert.strictEqual(yield* take(counter), 5);
        assert.strictEqual(word(), "here");
        Counter.release(counter, 5);
        assert.isUndefined(word());
      }),
    ),
  );

  it.effect("a wait that says its nonce is answered without a walk over what is kept", () =>
    five((counter) =>
      Effect.gen(function* () {
        for (let nonce = 5; nonce < 55; nonce++)
          yield* accepted(counter, nonce, 1, hashOf(`${nonce + 5}`));
        let walks = 0;
        const entries = counter.sent[Symbol.iterator].bind(counter.sent);
        counter.sent[Symbol.iterator] = () => {
          walks++;
          return entries();
        };
        Counter.word(counter, { hash: hashOf("59"), nonce: 54 }, 0);
        assert.strictEqual(walks, 0);
      }),
    ),
  );

  it.effect("that the node counted one at its nonce, for thirty seconds", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* Counter.settle(counter);
        const word = (at: number) => Counter.word(counter, { hash: hashOf("aa"), nonce: 4 }, at);
        assert.deepStrictEqual([word(29_999), word(30_000)], ["here", undefined]);
      }),
    ),
  );
});

describe("a nonce that was given back, once nothing above it is left", () => {
  /** 5 is given back, and 6 is lost: once the count is read, the counter starts again at 5. */
  const lost = Effect.fnUntraced(function* (counter: Counter.Counter) {
    assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
    yield* accepted(counter, 6);
    Counter.release(counter, 5);
    Counter.over(counter, { hash: hashOf("aa"), nonce: 6, became: "lost", by: undefined });
    Counter.doubt(counter);
    yield* Counter.settle(counter);
    assert.strictEqual(yield* Counter.peek(counter), 5);
  });

  it.effect("is the next one's when the program sends above it, and what is lost is not", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* lost(counter);
        yield* accepted(counter, 6, 1, hashOf("bb"));
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 7]);
      }),
    ),
  );

  it.effect("is the next one's too when something was refused there meanwhile", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* lost(counter);
        yield* Effect.exit(Counter.at(counter, 5, () => Effect.fail("not signed")));
        yield* accepted(counter, 6, 1, hashOf("bb"));
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 7]);
      }),
    ),
  );

  it.effect("is the next one's when the count is read while something is on its way above it", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* lost(counter);
        const { refuse } = yield* onItsWay((sending) => Counter.at(counter, 7, sending));
        Counter.doubt(counter);
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 6]);
        yield* refuse;
        assert.strictEqual(yield* take(counter), 7);
      }),
    ),
  );

  it.effect("is the next one's when it was lost while more fees for it were on their way", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* take(counter);
        yield* accepted(counter, 5);
        const { refuse } = yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "lost" });
        Counter.doubt(counter);
        yield* Counter.settle(counter);
        yield* refuse;
        yield* accepted(counter, 6, 1, hashOf("bb"));
        assert.deepStrictEqual([yield* take(counter), yield* take(counter)], [5, 7]);
      }),
    ),
  );

  it.effect(
    "is the next one's when a wait of the first lost it, and the second was raised too",
    () =>
      five((counter) =>
        Effect.gen(function* () {
          const content = hashOf("cc");
          const raise: Sends = (sending) => Counter.instead(counter, 5, [content], sending);
          const accepts = (hash: Hash.Hash) => () =>
            Effect.succeed({ hash, raw: undefined, isTaken: false, content });
          yield* take(counter);
          yield* Counter.at(counter, 5, accepts(hashOf("aa")));
          yield* Counter.instead(counter, 5, [content], accepts(hashOf("bb")));
          Counter.used(counter, 5);
          const { refuse } = yield* onItsWay(raise);
          Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "lost" });
          yield* refuse;
          assert.deepStrictEqual(kept(counter), []);
          assert.strictEqual(yield* take(counter), 5);
        }),
      ),
  );

  it.effect("is not to be filled: nothing waits for it", () =>
    five((counter) =>
      Effect.gen(function* () {
        for (const nonce of [5, 6, 7]) assert.strictEqual(yield* take(counter), nonce);
        yield* accepted(counter, 6);
        Counter.release(counter, 5);
        Counter.release(counter, 7);
        assert.deepStrictEqual([yield* Counter.gaps(counter), counter.holes], [[5], [5, 7]]);
      }),
    ),
  );

  it.effect("is not to be filled either while something is on its way there", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* Counter.settle(counter);
        yield* onItsWay((sending) => Counter.at(counter, 5, sending));
        // it needs two in a row, and passes over 5
        assert.strictEqual(yield* take(counter, 2), 6);
        yield* accepted(counter, 6, 2);
        assert.deepStrictEqual([yield* Counter.gaps(counter), counter.holes], [[], []]);
      }),
    ),
  );

  it.effect("nor is that of an authorization, while the one that carries it is on its way", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter, 2), 5);
        assert.strictEqual(yield* take(counter), 7);
        yield* accepted(counter, 7);
        Counter.release(counter, 5, 2);
        yield* onItsWay((sending) => Counter.at(counter, 5, sending, 2));
        assert.deepStrictEqual([yield* Counter.gaps(counter), counter.holes], [[], []]);
      }),
    ),
  );

  it.effect("is not one that the program passed over itself", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* lost(counter);
        yield* accepted(counter, 9, 1, hashOf("bb"));
        assert.deepStrictEqual(
          [yield* take(counter), yield* take(counter), yield* take(counter)],
          [5, 6, 10],
        );
      }),
    ),
  );
});
