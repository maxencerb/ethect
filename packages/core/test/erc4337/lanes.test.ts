import { assert, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { EntryPoint, type SmartAccount } from "../../src/erc4337.ts";
import { type Hash, RpcError, Transport } from "../../src/index.ts";
import * as Lanes from "../../src/erc4337/account/lanes.ts";
import { accounts } from "../crypto/keys.ts";
import { silence } from "./kit.ts";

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
    lanes.settled(hash(1), 1n);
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
    lanes.settled(hash(1), 1n);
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
    lanes.settled(hash(1), 10n);
    // the node still says the nonce that was used
    assert.deepStrictEqual([nonce, yield* lanes.nonce(lane)], [4n, 5n]);
    // the bundler refused that one: the node is believed again
    lanes.refused(lane);
    assert.strictEqual(yield* lanes.nonce(lane), 4n);
  }).pipe(Effect.provide(node(4n))),
);

const refused = (message: string) => Effect.fail(RpcError.fromWire({ code: -32000, message }));

/**
 * A node at a height, for which no nonce of any lane is used. It may not say its height, or not
 * have a block by its number, and something may happen before it answers its first question, the
 * next one…
 */
const unused = (
  height: bigint,
  {
    noHeight,
    noBlock,
    meanwhile = () => {},
  }: {
    readonly noHeight?: Effect.Effect<never, Transport.Error>;
    readonly noBlock?: Effect.Effect<never, Transport.Error> | undefined;
    readonly meanwhile?: (question: number) => void;
  } = {},
) => {
  let questions = 0;
  return Layer.succeed(Transport.Transport)({
    request: (method, params) =>
      Effect.suspend(() => {
        meanwhile(++questions);
        if (method === "eth_blockNumber") {
          return noHeight ?? Effect.succeed(`0x${height.toString(16)}`);
        }
        const [{ data }, block] = params as unknown as readonly [{ readonly data: string }, string];
        return noBlock !== undefined && block !== "latest"
          ? noBlock
          : Effect.succeed(`0x${data.slice(-48)}${"0".repeat(16)}`);
      }),
  });
};

const headerNotFound = refused("header not found");

/** A lane whose last operation used its first nonce, in the block somebody saw it in, if any did. */
const goingOn = Effect.fnUntraced(function* (seen: bigint | undefined, firstKey = 0n) {
  const lanes = Lanes.make(account, firstKey);
  const lane = yield* lanes.on((lane) =>
    Effect.sync(() => {
      lanes.sent(hash(1), { lane, nonce: lane.key << 64n, since: 10n, deploys: false });
      return lane;
    }),
  );
  if (seen !== undefined) lanes.settled(hash(1), seen);
  return { lanes, lane };
});

for (const [what, seen, there, expected] of [
  ["a node that is behind the block that used its last nonce is no reason", 11n, unused(10n), 1n],
  ["nor is one that refuses that block", 11n, unused(12n, { noBlock: headerNotFound }), 1n],
  ["nor is an operation whose block nobody saw", undefined, unused(12n), 1n],
  ["a block as high as that one does not have it: undone", 11n, unused(11n), 1n << 64n],
] as const) {
  it.effect(`a lane has another key once a reorganization undid its last operation: ${what}`, () =>
    Effect.gen(function* () {
      const { lanes, lane } = yield* goingOn(seen);
      assert.strictEqual(yield* lanes.nonce(lane), expected);
      // and it stays on that one
      assert.strictEqual(yield* lanes.nonce(lane), expected);
    }).pipe(Effect.provide(there)),
  );
}

for (const [what, there, failure] of [
  [
    "a node that does not say how high it is",
    unused(12n, { noHeight: refused("too many connections") }),
    "RpcError",
  ],
  ["no answer of what was at that height", unused(12n, { noBlock: silence }), "TransportError"],
] as const) {
  it.effect(`${what} fails the send: nothing was sent`, () =>
    Effect.gen(function* () {
      const { lanes, lane } = yield* goingOn(11n);
      const error = yield* Effect.flip(lanes.nonce(lane)).pipe(Effect.provide(there));
      assert.strictEqual(error._tag, failure);
      // and the next one asks again
      assert.strictEqual(yield* lanes.nonce(lane), 1n << 64n);
    }).pipe(Effect.provide(unused(12n))),
  );
}

for (const [index, asked] of ["its nonce", "the last block", "its nonce at that one"].entries()) {
  for (const noBlock of [undefined, headerNotFound]) {
    it.effect(
      `a look gives the lane another key while a send asks for ${asked}: its nonce is of that key${noBlock ? ", on a node that refuses the block" : ""}`,
      () =>
        Effect.gen(function* () {
          const { lanes, lane } = yield* goingOn(11n, 7n);
          const meanwhile = (question: number) => {
            // somebody looks at the last operation, and sees that no block has it any more
            if (question === index + 1) lanes.settled(hash(1));
          };
          const nonce = yield* lanes
            .nonce(lane)
            .pipe(Effect.provide(unused(12n, { noBlock, meanwhile })));
          assert.deepStrictEqual([nonce, lane.key], [8n << 64n, 8n]);
        }).pipe(Effect.provide(unused(10n))),
    );
  }
}

it.effect("and while one is signed: the lane goes on from the nonce that one took", () =>
  Effect.gen(function* () {
    const { lanes, lane } = yield* goingOn(11n, 7n);
    const nonce = yield* lanes.nonce(lane);
    lanes.settled(hash(1));
    lanes.sent(hash(2), { lane, nonce, since: 10n, deploys: false });
    lanes.settled(hash(2), 12n);
    assert.deepStrictEqual([nonce, yield* lanes.nonce(lane)], [(7n << 64n) + 1n, (7n << 64n) + 2n]);
  }).pipe(Effect.provide(unused(10n))),
);

it.effect("the block of an operation says nothing of the next one on its lane", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    const sent = (index: number, nonce: bigint) =>
      lanes.on((lane) =>
        Effect.sync(() => {
          lanes.sent(hash(index), { lane, nonce, since: 10n, deploys: false });
          return lane;
        }),
      );
    yield* sent(1, 0n);
    lanes.settled(hash(1), 11n);
    const lane = yield* sent(2, 1n);
    // a late look at the first one, while nobody has seen the block of the second
    lanes.settled(hash(1), 11n);
    assert.strictEqual(yield* lanes.nonce(lane), 2n);
  }).pipe(Effect.provide(unused(12n))),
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
      lanes.settled(hash(1));
      keys.push(yield* send(lanes, 3));
      lanes.settled(hash(3), 1n);
      keys.push(yield* send(lanes, 4));
      assert.deepStrictEqual(keys, [0n, 1n, 2n, 2n]);
    }).pipe(Effect.provide(node(0n))),
);

it.effect("and so does one that was in a block, once a reorganization undid it", () =>
  Effect.gen(function* () {
    const lanes = Lanes.make(account, 0n);
    const keys = [yield* send(lanes, 1)];
    lanes.settled(hash(1), 1n);
    lanes.settled(hash(1));
    keys.push(yield* send(lanes, 2));
    // the next look at the first one says the same, and is no reason to leave a lane again
    lanes.settled(hash(1));
    lanes.settled(hash(2), 1n);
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
    lanes.settled(hash(1));
    assert.deepStrictEqual([lane.key, yield* lanes.nonce(lane)], [8n, 4n]);
  }).pipe(Effect.provide(node(4n))),
);
