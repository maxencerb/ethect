import { assert, describe, it } from "@effect/vitest";
import { Cache, Effect, Exit } from "effect";
import { TestClock } from "effect/testing";
import {
  Abi,
  Address,
  Call,
  Erc20,
  Erc4626,
  Fn,
  type Hex,
  type Transport,
  TransportError,
} from "../../../src/index.ts";
import { TypeId } from "../../../src/contract/internal/function.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

/** The calls each `eth_call` the node got carried: an aggregate's, or 1 for a call of its own. */
const sent = (node: ReturnType<typeof FakeNode.make>) =>
  callsOf(node).map(({ calls }) => calls?.length ?? 1);

/** How many calls the node ran, in all. */
const ran = (node: ReturnType<typeof FakeNode.make>) => sent(node).reduce((a, b) => a + b, 0);

/** A function that returns its argument, under the rule given: a definition of its own each time. */
const echo = (cache?: Fn.Cache<bigint, Fn.Failure<never>>) =>
  Fn.view<[value: bigint]>()("echo", {
    inputs: [Abi.uint256],
    outputs: Abi.uint256,
    ...(cache !== undefined && { cache }),
  });

/** The value this node reverts at. */
const REVERTS = 13n;

/** A node whose contracts return their argument, and revert at {@link REVERTS}. */
const reverting = () =>
  FakeNode.make({
    contract: ({ data }) => {
      const value = BigInt(`0x${data.slice(-64)}`);
      return value === REVERTS ? { revert: "0x" } : FakeNode.word(value);
    },
  });

const down = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node cannot be reached",
});

/** A node that fails every request while `failing.now` is set. */
const flaky = () => {
  const failing = { now: false };
  const node = FakeNode.make({
    before: () => (failing.now ? Effect.fail(down) : Effect.void),
  });
  return { node, failing };
};

const twice = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.all([read, read], { concurrency: 1 });

/** Reads at once. */
const together = <A, E, R>(...reads: ReadonlyArray<Effect.Effect<A, E, R>>) =>
  Effect.all(reads, { concurrency: "unbounded" });

/**
 * A node that takes its time: a request yields before it is answered, so that a read issued
 * beside it is on its way. On `Call.direct`, which merges nothing itself, only the memory of a
 * function shares a read.
 */
const slow = () => FakeNode.make({ before: () => Effect.yieldNow });

/** Runs on `Call.direct` with this node. */
const onDirect =
  (node: ReturnType<typeof FakeNode.make>) =>
  <A, E>(effect: Effect.Effect<A, E, Call.Reader | Transport.Transport>) =>
    effect.pipe(Effect.provide(Call.direct), node.provide);

describe("timeToLive, as the page's table says", () => {
  it.effect("none, the default: read past the cache, and not shared on its way", () =>
    Effect.gen(function* () {
      const node = slow();
      const read = echo()(1n).at(TOKEN);
      assert.deepStrictEqual(yield* twice(read).pipe(onDirect(node)), [1n, 1n]);
      // two at once, on a reader that merges nothing itself: two requests
      assert.deepStrictEqual(yield* together(read, read).pipe(onDirect(node)), [1n, 1n]);
      assert.strictEqual(node.count("eth_call"), 4);
      // no memory is made for it
      const cache = yield* Call.cacheOf(echo()).pipe(node.provide);
      assert.strictEqual(yield* Cache.size(cache), 0);
    }),
  );

  it.effect("0: not kept, and a read on its way is waited for", () =>
    Effect.gen(function* () {
      const node = slow();
      const read = echo({ timeToLive: 0 })(1n).at(TOKEN);
      yield* twice(read).pipe(onDirect(node));
      assert.strictEqual(node.count("eth_call"), 2);
      assert.deepStrictEqual(yield* together(read, read, read).pipe(onDirect(node)), [1n, 1n, 1n]);
      assert.strictEqual(node.count("eth_call"), 3);
      // a rule by the program alone is a rule too
      const bare = echo();
      const ruled = Call.caching({ functions: [Call.rule(bare, { timeToLive: 0 })] });
      yield* together(bare(2n).at(TOKEN), bare(2n).at(TOKEN)).pipe(
        Effect.provide(ruled),
        onDirect(node),
      );
      assert.strictEqual(node.count("eth_call"), 4);
    }),
  );

  it.effect('"1 minute": the answer holds a minute, then is asked again', () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = echo({ timeToLive: "1 minute" })(1n).at(TOKEN);
      yield* twice(read).pipe(node.provide);
      assert.strictEqual(ran(node), 1);
      yield* TestClock.adjust("59 seconds");
      yield* read.pipe(node.provide);
      assert.strictEqual(ran(node), 1);
      yield* TestClock.adjust("1 second");
      yield* read.pipe(node.provide);
      assert.strictEqual(ran(node), 2);
    }),
  );

  it.effect('"Infinity": the answer holds at every block, so its key has none', () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      yield* read.pipe(node.provide);
      yield* TestClock.adjust("1000 days");
      yield* read.pipe(Call.block(3n), node.provide);
      yield* read.pipe(Call.block({ blockHash: node.chain.at(4).hash }), node.provide);
      assert.strictEqual(ran(node), 1);
    }),
  );

  it.effect("(exit) => …: decided by the answer, and the key keeps its block", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const made = echo({
        timeToLive: (exit) => (Exit.isSuccess(exit) && exit.value !== 0n ? "Infinity" : 0),
      });
      // an answer of 0: not kept
      yield* twice(made(0n).at(TOKEN)).pipe(node.provide);
      assert.strictEqual(ran(node), 2);
      // another: kept for good, at its block
      yield* twice(made(1n).at(TOKEN)).pipe(node.provide);
      assert.strictEqual(ran(node), 3);
      yield* TestClock.adjust("1000 days");
      yield* made(1n).at(TOKEN).pipe(node.provide);
      assert.strictEqual(ran(node), 3);
      // at another block, the key is another one
      yield* made(1n).at(TOKEN).pipe(Call.block(3n), node.provide);
      assert.strictEqual(ran(node), 4);
    }),
  );
});

describe("what is never kept", () => {
  it.effect("a revert under a duration, which a function rule can keep", () =>
    Effect.gen(function* () {
      const node = reverting();
      const minute = echo({ timeToLive: "1 minute" })(REVERTS).at(TOKEN);
      const [first, second] = yield* twice(Effect.exit(minute)).pipe(node.provide);
      assert.isTrue(Exit.isFailure(first) && Exit.isFailure(second));
      assert.strictEqual(ran(node), 2);
      // a rule that looks at the exit keeps the revert
      const failures = echo({ timeToLive: (exit) => (Exit.isFailure(exit) ? "1 minute" : 0) });
      const [one, two] = yield* twice(Effect.exit(failures(REVERTS).at(TOKEN))).pipe(node.provide);
      assert.isTrue(Exit.isFailure(one));
      assert.deepStrictEqual(one, two);
      assert.strictEqual(ran(node), 3);
    }),
  );

  it.effect("a failure of the node, whatever the rule", () =>
    Effect.gen(function* () {
      const { node, failing } = flaky();
      const read = echo({ timeToLive: () => "Infinity" })(1n).at(TOKEN);
      failing.now = true;
      const failed = yield* Effect.flip(read).pipe(node.provide);
      assert.strictEqual(failed, down);
      failing.now = false;
      assert.strictEqual(yield* read.pipe(node.provide), 1n);
      assert.strictEqual(node.count("eth_call"), 2);
    }),
  );
});

describe("the rules the standards come with", () => {
  it("what never changes for good, a name a day, with room for a token list", () => {
    const ruleOf = (fn: Fn.Any) => fn[TypeId].rules.cache;
    const forever = { timeToLive: "Infinity", capacity: 10_000 };
    const day = { timeToLive: "1 day", capacity: 10_000 };
    assert.deepStrictEqual(ruleOf(Erc20.decimals), forever);
    assert.deepStrictEqual(ruleOf(Erc4626.asset), forever);
    assert.deepStrictEqual(ruleOf(Erc20.symbol), day);
    assert.deepStrictEqual(ruleOf(Erc20.name), day);
  });

  it.effect("a list of 3,000 tokens is read once", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({ contract: () => FakeNode.word(18) });
      const list = Array.from({ length: 3000 }, (_, index) =>
        Erc20(
          `0x${(index + 0x10000).toString(16).padStart(40, "0")}` as Address.Address,
        ).decimals(),
      );
      const read = Call.all(list).pipe(Effect.provide(Call.caching({})), node.provide);
      yield* read;
      const asked = node.requests.length;
      yield* read;
      assert.strictEqual(node.requests.length, asked);
    }),
  );
});

describe("the key", () => {
  const owner = Address.makeUnsafe("0x00000000000000000000000000000000000000aa");
  const at = TOKEN.toLowerCase();

  it.effect("is the block, the address and the calldata, in lowercase", () =>
    Effect.gen(function* () {
      const call = echo()(1n).at(TOKEN);
      const data = (yield* Call.encode(call)).data;
      assert.strictEqual(yield* Call.cacheKey(call), `latest:${at}:${data}`);
      assert.strictEqual(yield* Call.cacheKey(call, { block: 12n }), `12:${at}:${data}`);
      assert.strictEqual(yield* Call.cacheKey(call).pipe(Call.block("safe")), `safe:${at}:${data}`);
      // the argument wins over what is piped
      assert.strictEqual(
        yield* Call.cacheKey(call, { block: 12n }).pipe(Call.block("safe")),
        `12:${at}:${data}`,
      );
      const hash = `0x${"AB".repeat(32)}` as Hex.Hex;
      assert.strictEqual(
        yield* Call.cacheKey(call, { block: { blockHash: hash } }),
        `${hash.toLowerCase()}:${at}:${data}`,
      );
      // a hash the node must find on the canonical chain is a key of its own
      assert.strictEqual(
        yield* Call.cacheKey(call, { block: { blockHash: hash, requireCanonical: true } }),
        `${hash.toLowerCase()}!:${at}:${data}`,
      );
      assert.strictEqual(
        yield* Call.cacheKey(call, { block: { blockNumber: 7n } }),
        `7:${at}:${data}`,
      );
    }),
  );

  it.effect("two spellings of an address are one read: one request", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo({ timeToLive: "Infinity" });
      const typed = `0x${"aB".repeat(20)}` as Address.Address;
      const lower = typed.toLowerCase() as Address.Address;
      assert.strictEqual(
        yield* Call.cacheKey(fn(1n).at(typed)),
        yield* Call.cacheKey(fn(1n).at(lower)),
      );
      yield* fn(1n).at(typed).pipe(node.provide);
      yield* fn(1n).at(lower).pipe(node.provide);
      assert.strictEqual(node.count("eth_call"), 1);
    }),
  );

  it.effect("ends with the sender, when one is said", () =>
    Effect.gen(function* () {
      const call = echo()(1n).at(TOKEN);
      const data = (yield* Call.encode(call)).data;
      assert.strictEqual(
        yield* Call.cacheKey(call, { from: owner }),
        `latest:${at}:${data}:${owner.toLowerCase()}`,
      );
      assert.strictEqual(
        yield* Call.cacheKey(call).pipe(Call.from(owner)),
        `latest:${at}:${data}:${owner.toLowerCase()}`,
      );
    }),
  );

  it.effect('has no block under the constant "Infinity", and has one under a function', () =>
    Effect.gen(function* () {
      const forever = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      const data = (yield* Call.encode(forever)).data;
      assert.strictEqual(yield* Call.cacheKey(forever, { block: 12n }), `${at}:${data}`);
      const decided = echo({ timeToLive: () => "Infinity" })(1n).at(TOKEN);
      assert.strictEqual(yield* Call.cacheKey(decided), `latest:${at}:${data}`);
    }),
  );

  it.effect("is the one a read is kept under", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo({ timeToLive: "1 minute" });
      const read = fn(1n).at(TOKEN);
      yield* read.pipe(Call.from(owner), node.provide);
      const cache = yield* Call.cacheOf(fn).pipe(node.provide);
      assert.deepStrictEqual(Array.from(yield* Cache.keys(cache)), [
        yield* Call.cacheKey(read, { from: owner }),
      ]);
    }),
  );
});

describe("at a block hash", () => {
  it.effect("an answer is kept across waves, with no rule", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const hash = node.chain.at(3).hash;
      const read = echo()(1n)
        .at(TOKEN)
        .pipe(Call.block({ blockHash: hash }));
      yield* twice(read).pipe(node.provide);
      yield* TestClock.adjust("1000 days");
      yield* read.pipe(node.provide);
      assert.strictEqual(ran(node), 1);
      // at latest, the same function is not kept
      yield* twice(echo()(1n).at(TOKEN)).pipe(node.provide);
      assert.strictEqual(ran(node), 3);
    }),
  );

  it.effect("a revert follows the rule", () =>
    Effect.gen(function* () {
      const node = reverting();
      const hash = node.chain.at(3).hash;
      const read = Effect.exit(
        echo()(REVERTS)
          .at(TOKEN)
          .pipe(Call.block({ blockHash: hash })),
      );
      yield* twice(read).pipe(node.provide);
      assert.strictEqual(ran(node), 2);
    }),
  );

  it.effect("with requireCanonical, the node is asked again: a reorg changes what it says", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const at = { blockHash: node.chain.at(3).hash, requireCanonical: true } as const;
      yield* twice(echo()(1n).at(TOKEN).pipe(Call.block(at))).pipe(node.provide);
      assert.strictEqual(ran(node), 2);
      // under a rule, it holds for the rule's time, as at a number
      const minute = echo({ timeToLive: "1 minute" })(2n).at(TOKEN).pipe(Call.block(at));
      yield* twice(minute).pipe(node.provide);
      assert.strictEqual(ran(node), 3);
      yield* TestClock.adjust("1 minute");
      yield* minute.pipe(node.provide);
      assert.strictEqual(ran(node), 4);
    }),
  );

  it.effect("with requireCanonical, is another key than the same hash without", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const hash = node.chain.at(3).hash;
      const read = echo()(1n).at(TOKEN);
      yield* read.pipe(Call.block({ blockHash: hash }), node.provide);
      yield* read.pipe(Call.block({ blockHash: hash, requireCanonical: true }), node.provide);
      assert.strictEqual(ran(node), 2);
    }),
  );
});

describe("past the cache, with nothing shared", () => {
  const forever = echo({ timeToLive: "Infinity" });
  const read = forever(1n).at(TOKEN);
  const owner = Address.makeUnsafe("0x00000000000000000000000000000000000000aa");

  /**
   * Reads twice in sequence, then twice at once on `Call.direct`: what the node ran. (The
   * batching reader sends the same call of one wave once, with or without a cache.)
   */
  const asked = <A, E>(effect: Effect.Effect<A, E, Call.Reader | Transport.Transport>) =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      yield* twice(effect).pipe(node.provide);
      yield* Effect.all([effect, effect], { concurrency: "unbounded" }).pipe(
        Effect.provide(Call.direct),
        node.provide,
      );
      return node;
    });

  it.effect("a call with no definition: Call.raw", () =>
    Effect.gen(function* () {
      const data = (yield* Call.encode(read)).data;
      const node = yield* asked(Call.raw({ to: TOKEN, data }));
      assert.strictEqual(ran(node), 4);
    }),
  );

  it.effect("a read of the state of the chain", () =>
    Effect.gen(function* () {
      const node = yield* asked(Call.blockNumber);
      assert.strictEqual(node.requests.length, 4);
    }),
  );

  it.effect("cache: false, piped as Call.uncached", () =>
    Effect.gen(function* () {
      assert.strictEqual(ran(yield* asked(read.pipe(Call.uncached))), 4);
      // and it keeps nothing a later read finds
      const node = FakeNode.make();
      yield* read.pipe(Call.uncached, node.provide);
      yield* read.pipe(node.provide);
      assert.strictEqual(ran(node), 2);
    }),
  );

  it.effect("cache: false as a key of Call.all", () =>
    Effect.gen(function* () {
      const node = yield* asked(Call.all([read], { cache: false }));
      assert.strictEqual(ran(node), 4);
    }),
  );

  it.effect("gas, a state override, a block override", () =>
    Effect.gen(function* () {
      assert.strictEqual(ran(yield* asked(read.pipe(Call.gas(100_000n)))), 4);
      const override = { [TOKEN]: { balance: 1n } };
      assert.strictEqual(ran(yield* asked(read.pipe(Call.stateOverride(override)))), 4);
      assert.strictEqual(ran(yield* asked(read.pipe(Call.blockOverride({ number: 5n })))), 4);
    }),
  );

  it.effect("but a read with a sender is kept", () =>
    Effect.gen(function* () {
      assert.strictEqual(ran(yield* asked(read.pipe(Call.from(owner)))), 1);
    }),
  );
});

describe("Call.fresh", () => {
  /** A node whose contracts answer how many calls it ran before, so each answer is new. */
  const counting = () => {
    let calls = 0n;
    return FakeNode.make({ contract: () => FakeNode.word(calls++) });
  };

  it.effect("asks the node, and keeps the new answer in place of the old", () =>
    Effect.gen(function* () {
      const node = counting();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      assert.strictEqual(yield* read.pipe(node.provide), 0n);
      assert.strictEqual(yield* read.pipe(Call.fresh, node.provide), 1n);
      assert.strictEqual(yield* read.pipe(node.provide), 1n);
      assert.strictEqual(ran(node), 2);
    }),
  );

  it.effect("holds for every read inside an effect it is piped on, and as a key of Call.all", () =>
    Effect.gen(function* () {
      const node = counting();
      const fn = echo({ timeToLive: "Infinity" });
      const [one, two] = [fn(1n).at(TOKEN), fn(2n).at(TOKEN)];
      assert.deepStrictEqual(yield* Call.all([one, two]).pipe(node.provide), [0n, 1n]);
      assert.deepStrictEqual(
        yield* Effect.all([one, two], { concurrency: "unbounded" }).pipe(Call.fresh, node.provide),
        [2n, 3n],
      );
      assert.deepStrictEqual(yield* Call.all([one, two], { fresh: true }).pipe(node.provide), [
        4n,
        5n,
      ]);
      assert.deepStrictEqual(yield* Call.all([one, two]).pipe(node.provide), [4n, 5n]);
      assert.strictEqual(ran(node), 6);
    }),
  );

  it.effect("two at once ask twice on Call.direct, once on the reader that batches", () =>
    Effect.gen(function* () {
      const node = slow();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN).pipe(Call.fresh);
      yield* together(read, read).pipe(onDirect(node));
      assert.strictEqual(node.count("eth_call"), 2);
      const batched = FakeNode.make();
      yield* together(read, read).pipe(batched.provide);
      assert.deepStrictEqual(sent(batched), [1]);
    }),
  );

  it.effect("that fails drops the kept answer: the next read asks the node", () =>
    Effect.gen(function* () {
      const { node, failing } = flaky();
      const read = echo({ timeToLive: "Infinity" })(1n).at(TOKEN);
      yield* read.pipe(node.provide);
      failing.now = true;
      assert.strictEqual(yield* Effect.flip(read.pipe(Call.fresh, node.provide)), down);
      failing.now = false;
      assert.strictEqual(yield* read.pipe(node.provide), 1n);
      assert.strictEqual(node.count("eth_call"), 3);
    }),
  );
});

describe("capacity", () => {
  it.effect("0 keeps nothing, and still shares a read on its way", () =>
    Effect.gen(function* () {
      const node = slow();
      const read = echo({ timeToLive: "Infinity", capacity: 0 })(1n).at(TOKEN);
      yield* twice(read).pipe(onDirect(node));
      assert.strictEqual(node.count("eth_call"), 2);
      // three at once on a reader that merges nothing: one request, shared by the memory
      yield* together(read, read, read).pipe(onDirect(node));
      assert.strictEqual(node.count("eth_call"), 3);
    }),
  );

  it.effect("past it, the answer read least recently leaves first", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const fn = echo({ timeToLive: "Infinity", capacity: 2 });
      const [a, b, c] = [fn(1n).at(TOKEN), fn(2n).at(TOKEN), fn(3n).at(TOKEN)];
      yield* Effect.all([a, b, a, c], { concurrency: 1 }).pipe(node.provide);
      assert.strictEqual(ran(node), 3);
      // `a` was read after `b`: `b` left
      yield* a.pipe(node.provide);
      assert.strictEqual(ran(node), 3);
      yield* b.pipe(node.provide);
      assert.strictEqual(ran(node), 4);
    }),
  );
});

describe("a read of the state in a Call.all", () => {
  it.effect("at a moving tag, asks again every call whose key has a block", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const minute = echo({ timeToLive: "1 minute" })(1n).at(TOKEN);
      const forever = echo({ timeToLive: "Infinity" })(2n).at(TOKEN);
      yield* Call.all([minute, forever]).pipe(node.provide);
      assert.deepStrictEqual(sent(node), [2]);
      const [balance, , block] = yield* Call.all([minute, forever, Call.blockNumber]).pipe(
        node.provide,
      );
      assert.strictEqual(balance, 1n);
      assert.strictEqual(block, 9n);
      // the minute's call and the block number, in one request; `forever` from memory
      assert.deepStrictEqual(sent(node), [2, 2]);
      // without the state, the minute holds
      yield* Call.all([minute, forever]).pipe(node.provide);
      assert.deepStrictEqual(sent(node), [2, 2]);
    }),
  );

  it.effect("at a number, takes what is kept", () =>
    Effect.gen(function* () {
      const node = FakeNode.make();
      const minute = echo({ timeToLive: "1 minute" })(1n).at(TOKEN);
      yield* minute.pipe(Call.block(5n), node.provide);
      yield* Call.all([minute, Call.blockNumber], { block: 5n }).pipe(node.provide);
      // the token was asked once: the second time, the call was taken from memory
      const targets = callsOf(node).flatMap(({ to, calls }) => calls ?? [to]);
      assert.strictEqual(targets.filter((target) => target.toLowerCase() === TOKEN).length, 1);
    }),
  );
});
