import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { type Hash, Transport } from "../../../src/index.ts";
import * as Counter from "../../../src/signer/local/counter.ts";
import { alice } from "./kit.ts";

/** A node where the account is at `count`. */
const at = (count: number) =>
  Effect.provideService(
    Transport.Transport,
    Transport.Transport.of({ request: () => Effect.succeed(`0x${count.toString(16)}`) }),
  );

/** The counter of alice, on a node where they are at 5. */
const five = <A, E>(test: (counter: Counter.Counter) => Effect.Effect<A, E, Transport.Transport>) =>
  Effect.flatMap(Counter.of(alice.address, 1), test).pipe(at(5));

/** A send takes its nonces once the count is read, when the counter is in doubt. */
const take = (counter: Counter.Counter, count?: number) =>
  Effect.map(Counter.settle(counter), () => Counter.take(counter, count));

const hashOf = (byte: string) => `0x${byte.repeat(32)}` as Hash.Hash;

/** A node accepted a transaction that takes `count` nonces, and its send is over. */
const accepted = (counter: Counter.Counter, nonce: number, count = 1, hash = hashOf("aa")) =>
  Counter.at(
    counter,
    nonce,
    () => Effect.succeed({ hash, raw: undefined, isTaken: false }),
    count,
  ).pipe(Effect.tap(() => Effect.sync(() => Counter.used(counter, nonce, count))));

/** The nonces something is kept at. */
const kept = ({ sent }: Counter.Counter) => [...sent.keys()].sort((a, b) => a - b);

describe("the nonces of a transaction that authorizes", () => {
  it.effect(
    "are not those a program chose for a send of its own, and what is passed over is next",
    () =>
      five((counter) =>
        Effect.gen(function* () {
          yield* Counter.settle(counter);
          const chosen = yield* Deferred.make<never>();
          yield* Effect.forkChild(Counter.at(counter, 6, () => Deferred.await(chosen)));
          yield* Effect.yieldNow;
          assert.strictEqual(yield* Counter.peek(counter, 2), 7);
          assert.deepStrictEqual([yield* take(counter, 2), yield* take(counter)], [7, 5]);
          assert.strictEqual(yield* take(counter), 9);
        }),
      ),
  );

  it.effect("are given to what replaces it, unless the program sent something at the second", () =>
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
        yield* accepted(counter, 6);
        assert.isUndefined(yield* instead);
        assert.strictEqual(yield* take(counter), 7);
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
        yield* take(counter, 2);
        yield* accepted(counter, 5, 2);
        Counter.over(counter, { hash: hashOf("aa"), became: "mined" });
        // the node takes one at 5: nothing is mined there any more, nor above it
        yield* accepted(counter, 5, 1, hashOf("bb"));
        assert.strictEqual(yield* take(counter), 6);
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
          const refused = yield* Deferred.make<never, string>();
          const raise = Counter.instead(counter, 5, [content], () => Deferred.await(refused), 2);
          const raising = yield* Effect.forkChild(Effect.exit(raise));
          yield* Effect.yieldNow;
          Counter.over(counter, { hash: hashOf("aa"), nonce: 5, became: "lost" });
          yield* Deferred.fail(refused, "not signed");
          yield* Fiber.join(raising);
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

  it.effect("are asked of the node when they come back and were never handed out", () =>
    five((counter) =>
      Effect.gen(function* () {
        yield* Counter.settle(counter);
        const refused = yield* Deferred.make<never, string>();
        const sending = Counter.at(counter, 5, () => Deferred.await(refused), 2);
        const sent = yield* Effect.forkChild(Effect.exit(sending));
        yield* Effect.yieldNow;
        assert.strictEqual(yield* take(counter), 7);
        assert.isFalse(Counter.inDoubt(counter));
        yield* Deferred.fail(refused, "not signed");
        yield* Fiber.join(sent);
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
        assert.deepStrictEqual(counter.holes, []);
        assert.isTrue(Counter.inDoubt(counter));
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

describe("a nonce that a send has, while the program sends something else there", () => {
  const content = hashOf("cc");
  /** What the program sends at 5, which another send has: accepted. */
  const chosen = (counter: Counter.Counter) =>
    Counter.at(counter, 5, () =>
      Effect.succeed({ hash: hashOf("aa"), raw: undefined, isTaken: false, content }),
    );
  /** More fees for it, on their way until they are refused. */
  const raised = Effect.fnUntraced(function* (counter: Counter.Counter) {
    const refused = yield* Deferred.make<never, string>();
    const raise = Counter.instead(counter, 5, [content], () => Deferred.await(refused));
    const raising = yield* Effect.forkChild(Effect.exit(raise));
    yield* Effect.yieldNow;
    return Effect.andThen(Deferred.fail(refused, "not signed"), Fiber.join(raising));
  });

  it.effect("ends without it, and more fees for the other one are refused: that one stays", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* take(counter), 5);
        yield* chosen(counter);
        const refusing = yield* raised(counter);
        Counter.release(counter, 5);
        assert.deepStrictEqual(counter.holes, []);
        yield* refusing;
        assert.deepStrictEqual([kept(counter), counter.holes], [[5], []]);
        assert.strictEqual(yield* take(counter), 6);
      }),
    ),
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
