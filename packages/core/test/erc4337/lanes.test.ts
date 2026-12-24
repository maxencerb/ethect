import { assert, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { EntryPoint, type SmartAccount } from "../../src/erc4337.ts";
import { type Hash, Transport } from "../../src/index.ts";
import * as Lanes from "../../src/erc4337/account/lanes.ts";
import { accounts } from "../crypto/keys.ts";

const account = {
  address: accounts[0]!.address,
  entryPoint: EntryPoint.v08,
} as SmartAccount.SmartAccount;

const hash = (index: number): Hash.Hash => `0x${index.toString(16).padStart(64, "0")}`;

/** A node that says one nonce for every lane, once it is let to. */
const node = (nonce: bigint, wait: Effect.Effect<void> = Effect.void) =>
  Layer.succeed(Transport.Transport)({
    request: () => Effect.as(wait, `0x${nonce.toString(16).padStart(64, "0")}`),
  });

/** Sends an operation, by its number: which lane it took. */
const send = (lanes: Lanes.Lanes, index: number) =>
  lanes.on((lane) =>
    Effect.sync(() => {
      lanes.sent(hash(index), { lane, nonce: lane.key << 64n, since: 0n, deploys: false });
      return lane.key;
    }),
  );

it.effect("sends at the same time never share a lane, whenever a fiber gives way", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    const together = Array.from({ length: 50 }, (_, index) => index);
    const held = yield* Effect.forEach(
      together,
      () =>
        Effect.gen(function* () {
          yield* Effect.yieldNow;
          return yield* lanes.on((lane) => Effect.as(Effect.yieldNow, lane.key));
        }),
      { concurrency: "unbounded" },
    );
    assert.strictEqual(new Set(held).size, together.length);
  }).pipe(Effect.provide(node(0n))),
);

it.effect("a send does not wait behind one that is on its way", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    const [first, second] = [yield* send(lanes, 1), yield* send(lanes, 2)];
    assert.deepStrictEqual([first, second], [0n, 1n]);
  }).pipe(Effect.provide(node(0n))),
);

it.effect("an operation that ended while its lane is looked at frees it once", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    const answer = yield* Deferred.make<void>();
    assert.strictEqual(yield* send(lanes, 1), 0n);
    // the second looks at the lane of the first, whose end is seen before the node answers
    const second = yield* Effect.forkChild(
      send(lanes, 2).pipe(Effect.provide(node(1n, Deferred.await(answer)))),
      { startImmediately: true },
    );
    lanes.settled(hash(1));
    assert.strictEqual(yield* send(lanes, 3), 1n);
    yield* Deferred.succeed(answer, undefined);
    assert.strictEqual(yield* Fiber.join(second), 0n);
  }).pipe(Effect.provide(node(0n))),
);

it.effect("a send that is interrupted while it looks gives the lane back", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    yield* send(lanes, 1);
    const second = yield* Effect.forkChild(
      send(lanes, 2).pipe(Effect.provide(node(1n, Effect.never))),
      { startImmediately: true },
    );
    yield* Fiber.interrupt(second);
    lanes.settled(hash(1));
    assert.strictEqual(yield* send(lanes, 3), 0n);
  }).pipe(Effect.provide(node(0n))),
);

it.effect("a lane goes on from its last operation when the node is a block behind", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    const { lane, nonce } = yield* lanes.on((lane) =>
      Effect.map(lanes.nonce(lane), (nonce) => {
        lanes.sent(hash(1), { lane, nonce, since: 0n, deploys: false });
        return { lane, nonce };
      }),
    );
    lanes.settled(hash(1));
    // the node still says the nonce that was used
    assert.deepStrictEqual([nonce, yield* lanes.nonce(lane)], [4n, 5n]);
    // the bundler refused that one: the node is believed again
    lanes.refused(lane);
    assert.strictEqual(yield* lanes.nonce(lane), 4n);
  }).pipe(Effect.provide(node(4n))),
);

it.effect("a send that fails gives its lane back", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    const refused = yield* Effect.flip(lanes.on((lane) => Effect.fail(lane.key)));
    assert.deepStrictEqual([refused, yield* send(lanes, 1)], [0n, 0n]);
  }).pipe(Effect.provide(node(0n))),
);

it.effect(
  "an operation that is over with its nonce unused leaves it: the bundler has it still",
  () =>
    Effect.gen(function* () {
      const lanes = Lanes.make(account, 0n);
      const keys = [yield* send(lanes, 1), yield* send(lanes, 2)];
      lanes.settled(hash(1), false);
      keys.push(yield* send(lanes, 3));
      lanes.settled(hash(3));
      keys.push(yield* send(lanes, 4));
      assert.deepStrictEqual(keys, [0n, 1n, 2n, 2n]);
    }).pipe(Effect.provide(node(0n))),
);

it.effect("and so does one that was in a block, once a reorganization undid it", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    const keys = [yield* send(lanes, 1)];
    lanes.settled(hash(1));
    lanes.settled(hash(1), false);
    keys.push(yield* send(lanes, 2));
    // the next look at the first one says the same, and is no reason to leave a lane again
    lanes.settled(hash(1), false);
    lanes.settled(hash(2));
    keys.push(yield* send(lanes, 3));
    assert.deepStrictEqual(keys, [0n, 1n, 1n]);
  }).pipe(Effect.provide(node(0n))),
);

it.effect("a lane that goes on with another key counts from what the chain says of that one", () =>
  Effect.gen(function* () {
    // which keys are its own is up to the account: they need not go up
    const lanes = Lanes.make({ ...account, nonceKey: (lane) => 9n - lane }, 0n);
    const lane = yield* lanes.on((lane) =>
      Effect.sync(() => {
        lanes.sent(hash(1), { lane, nonce: lane.key << 64n, since: 0n, deploys: false });
        return lane;
      }),
    );
    assert.strictEqual(lane.key, 9n);
    lanes.settled(hash(1), false);
    assert.deepStrictEqual([lane.key, yield* lanes.nonce(lane)], [8n, 4n]);
  }).pipe(Effect.provide(node(4n))),
);
