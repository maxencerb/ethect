import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Transport } from "../../../src/index.ts";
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

describe("the nonces of a transaction that authorizes", () => {
  it.effect("are two in a row, and the first is given", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* Counter.take(counter, 2), 5);
        assert.strictEqual(yield* Counter.take(counter), 7);
        assert.strictEqual(yield* Counter.take(counter, 3), 8);
        assert.strictEqual(yield* Counter.take(counter), 11);
      }),
    ),
  );

  it.effect("are given back together, and taken by one or by two", () =>
    five((counter) =>
      Effect.gen(function* () {
        const first = yield* Counter.take(counter, 2);
        yield* Counter.take(counter);
        Counter.release(counter, first, 2);
        assert.strictEqual(yield* Counter.take(counter, 2), 5);
        Counter.release(counter, first, 2);
        assert.deepStrictEqual(
          [
            yield* Counter.take(counter),
            yield* Counter.take(counter),
            yield* Counter.take(counter),
          ],
          [5, 6, 8],
        );
      }),
    ),
  );

  it.effect("are not taken over a hole that holds one alone", () =>
    five((counter) =>
      Effect.gen(function* () {
        const first = yield* Counter.take(counter);
        const second = yield* Counter.take(counter);
        Counter.release(counter, first);
        // 5 is free, and 6 is not: the two are past everything
        assert.strictEqual(yield* Counter.take(counter, 2), 7);
        assert.strictEqual(yield* Counter.take(counter), 5);
        // the last hole and the first never handed out are in a row
        Counter.release(counter, 8);
        assert.strictEqual(yield* Counter.take(counter, 2), 8);
        assert.strictEqual(yield* Counter.take(counter), 10);
        assert.strictEqual(second, 6);
      }),
    ),
  );

  it.effect("accepted at a nonce that was set: the counter is past both", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* Counter.take(counter), 5);
        Counter.accepted(counter, 6, 2);
        assert.strictEqual(yield* Counter.take(counter), 8);
      }),
    ),
  );

  it.effect("replaced by one that authorizes nothing: the second is free again", () =>
    five((counter) =>
      Effect.gen(function* () {
        const nonce = yield* Counter.take(counter, 2);
        Counter.accepted(counter, nonce, 2);
        // the same with more fees: nothing is given back
        Counter.accepted(counter, nonce, 2);
        assert.strictEqual(yield* Counter.peek(counter), 7);
        Counter.accepted(counter, nonce);
        assert.strictEqual(yield* Counter.peek(counter), 6);
        // and given back once
        Counter.accepted(counter, nonce);
        assert.strictEqual(yield* Counter.take(counter), 6);
        assert.strictEqual(yield* Counter.take(counter), 7);
      }),
    ),
  );

  it.effect("are all kept: the first of two is replaced, and gives its second nonce back", () =>
    five((counter) =>
      Effect.gen(function* () {
        for (const nonce of [5, 7]) {
          assert.strictEqual(yield* Counter.take(counter, 2), nonce);
          Counter.accepted(counter, nonce, 2);
        }
        Counter.accepted(counter, 5);
        assert.deepStrictEqual(yield* Counter.gaps(counter), [6]);
        assert.deepStrictEqual(
          [yield* Counter.take(counter), yield* Counter.take(counter)],
          [6, 9],
        );
      }),
    ),
  );

  it.effect("replaced by one that authorizes less: those past its own are free again", () =>
    five((counter) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* Counter.take(counter, 4), 5);
        Counter.accepted(counter, 5, 4);
        Counter.accepted(counter, 5, 2);
        assert.deepStrictEqual(
          [
            yield* Counter.take(counter),
            yield* Counter.take(counter),
            yield* Counter.take(counter),
          ],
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
        Counter.accepted(counter, 5, 2);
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
});
