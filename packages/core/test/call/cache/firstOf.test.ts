import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";
import { toFunctionSelector } from "viem";
import {
  Abi,
  type Address,
  Call,
  Erc20,
  Fn,
  Revert,
  TransportError,
  type Transport,
} from "../../../src/index.ts";
import { register } from "../../../src/internal/chain.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";

type Node = ReturnType<typeof FakeNode.make>;

/** The calls each `eth_call` the node got carried: an aggregate's, or 1 for a call of its own. */
const sent = (node: Node) => callsOf(node).map(({ calls }) => calls?.length ?? 1);

/** How many calls the node ran, in all. */
const ran = (node: Node) => sent(node).reduce((a, b) => a + b, 0);

// The asset under a wrapper, four ways.
const asset = Fn.view()("asset", { inputs: [], output: Abi.address }); // ERC-4626
const underlying = Fn.view()("underlying", { inputs: [], output: Abi.address }); // Compound
const UNDERLYING_ASSET_ADDRESS = Fn.view()("UNDERLYING_ASSET_ADDRESS", {
  inputs: [],
  output: Abi.address,
}); // Aave
const token = Fn.view()("token", { inputs: [], output: Abi.address }); // Yearn v2
const four = [asset, underlying, UNDERLYING_ASSET_ADDRESS, token] as const;

const C_USDC = "0x39aa39c021dfbae8fac545936693ac917d5e7563" as Address.Address;
const STEAK = "0xbeef01735c132ada46aa9aa4c54623caa92a64cb" as Address.Address;
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
const word = `0x${USDC.slice(2).padStart(64, "0")}` as const;

/**
 * A node where cUSDC answers `underlying()` and steakUSDC `asset()`, each with USDC, and each
 * reverts with no data on the other three. `answering` changes which function a wrapper
 * answers; `failing` makes every request fail, as a node that cannot be reached.
 */
const wrappers = (options: { readonly onChain?: boolean } = {}) => {
  const answering = new Map<Address.Address, string>([
    [C_USDC, toFunctionSelector("underlying()")],
    [STEAK, toFunctionSelector("asset()")],
  ]);
  const failing = { now: false };
  const node = FakeNode.make({
    contract: ({ to, data }) => (answering.get(to) === data ? word : { revert: "0x" }),
    before: () =>
      failing.now
        ? Effect.fail(
            new TransportError.TransportError({
              reason: { _tag: "Unreachable" },
              message: "The node cannot be reached",
            }),
          )
        : Effect.void,
  });
  if (options.onChain) register(node.transport, chain(10, { contracts: multicall3(0n) }));
  return { node, answering, failing };
};

/** Three reads, one after the other. */
const thrice = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.all([read, read, read], { concurrency: 1 });

describe("the asset under a wrapper, as the page counts it", () => {
  it.effect("in the open, a Call.all of the four: 12 calls in 3 requests", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const inTheOpen = Effect.map(
        Call.all(
          four.map((fn) => fn().at(C_USDC)),
          { mode: "result" },
        ),
        (answers) => answers.find(Result.isSuccess)?.success,
      );
      assert.deepStrictEqual(yield* thrice(inTheOpen).pipe(node.provide), [USDC, USDC, USDC]);
      assert.deepStrictEqual(sent(node), [4, 4, 4]);
    }),
  );

  it.effect("Fn.firstOf, its answer not kept: 6 calls in 3 requests", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const underlyingOf = Fn.firstOf(four);
      const read = underlyingOf().at(C_USDC);
      assert.deepStrictEqual(yield* thrice(read).pipe(node.provide), [USDC, USDC, USDC]);
      // the four, then the one that answered, alone
      assert.deepStrictEqual(sent(node), [4, 1, 1]);
    }),
  );

  it.effect('Fn.firstOf kept for "Infinity": 4 calls in 1 request', () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const underlyingOf = Fn.firstOf(four, { cache: { timeToLive: "Infinity" } });
      assert.deepStrictEqual(yield* thrice(underlyingOf().at(C_USDC)).pipe(node.provide), [
        USDC,
        USDC,
        USDC,
      ]);
      assert.deepStrictEqual(sent(node), [4]);
    }),
  );
});

describe("Fn.firstOf", () => {
  it.effect("gives the answer of the first in order that answers", () =>
    Effect.gen(function* () {
      const { node, answering } = wrappers();
      answering.set(C_USDC, toFunctionSelector("token()"));
      answering.set(STEAK, toFunctionSelector("asset()"));
      const underlyingOf = Fn.firstOf(four);
      assert.strictEqual(yield* underlyingOf().at(C_USDC).pipe(node.provide), USDC);
      assert.strictEqual(yield* underlyingOf().at(STEAK).pipe(node.provide), USDC);
    }),
  );

  it.effect("decodes with the function that answered: the answer is the union of theirs", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        contract: ({ data }) =>
          data === toFunctionSelector("count()") ? FakeNode.word(5n) : { revert: "0x" },
      });
      const count = Fn.view()("count", { inputs: [], output: Abi.uint256 });
      const either = Fn.firstOf([asset, count]);
      const answer = yield* either().at(C_USDC).pipe(node.provide);
      assert.strictEqual(answer, 5n);
      expectTypeOf(answer).toEqualTypeOf<bigint | Address.Address>();
      // kept the same way
      const kept = Fn.firstOf([asset, count], { cache: { timeToLive: "Infinity" } });
      assert.deepStrictEqual(
        yield* Effect.all([kept().at(C_USDC), kept().at(C_USDC)]).pipe(node.provide),
        [5n, 5n],
      );
    }),
  );

  it.effect("moves on from an answer that does not decode", () =>
    Effect.gen(function* () {
      // asset() answers a word that is no address: underlying() is next
      const node = FakeNode.make({
        contract: ({ data }) =>
          data === toFunctionSelector("asset()")
            ? `0x${"ff".repeat(32)}`
            : data === toFunctionSelector("underlying()")
              ? word
              : { revert: "0x" },
      });
      assert.strictEqual(yield* Fn.firstOf(four)().at(C_USDC).pipe(node.provide), USDC);
    }),
  );

  it.effect('"inTurn": the next only after one gave no answer', () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const underlyingOf = Fn.firstOf(four, { ask: "inTurn" });
      assert.strictEqual(yield* underlyingOf().at(C_USDC).pipe(node.provide), USDC);
      // asset(), then underlying(), each a request of its own
      assert.deepStrictEqual(sent(node), [1, 1]);
      yield* underlyingOf().at(C_USDC).pipe(node.provide);
      assert.deepStrictEqual(sent(node), [1, 1, 1]);
    }),
  );

  it.effect("fails the read on a failure of the node: it is no answer", () =>
    Effect.gen(function* () {
      const { node, failing } = wrappers();
      const underlyingOf = Fn.firstOf(four);
      failing.now = true;
      const failed = yield* Effect.flip(underlyingOf().at(C_USDC)).pipe(node.provide);
      assert.instanceOf(failed, TransportError.TransportError);
      const inTurn = yield* Effect.flip(Fn.firstOf(four, { ask: "inTurn" })().at(C_USDC)).pipe(
        node.provide,
      );
      assert.instanceOf(inTurn, TransportError.TransportError);
      // asked once in turn: the first failure ends it
      assert.strictEqual(node.count("eth_call"), 2);
    }),
  );

  it.effect("when none answers, fails with the failure of the last", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const NOBODY = "0x00000000000000000000000000000000000000aa" as Address.Address;
      const failed = yield* Effect.flip(Fn.firstOf(four)().at(NOBODY)).pipe(node.provide);
      assert.instanceOf(failed, Revert.Unknown);
      const inTurn = yield* Effect.flip(Fn.firstOf(four, { ask: "inTurn" })().at(NOBODY)).pipe(
        node.provide,
      );
      assert.instanceOf(inTurn, Revert.Unknown);
      // the last's: an answer it gives that does not decode
      const undecoded = FakeNode.make({ contract: () => `0x${"ff".repeat(32)}` });
      const decoded = yield* Effect.flip(Fn.firstOf(four)().at(NOBODY)).pipe(undecoded.provide);
      assert.include(decoded.message, "token");
    }),
  );

  it.effect("remembers the one that answered per transport, and asks all when it fails", () =>
    Effect.gen(function* () {
      const { node, answering } = wrappers();
      const other = wrappers();
      const underlyingOf = Fn.firstOf(four);
      yield* underlyingOf().at(C_USDC).pipe(node.provide);
      yield* underlyingOf().at(C_USDC).pipe(node.provide);
      assert.deepStrictEqual(sent(node), [4, 1]);
      // another transport, given for no chain, has a memory of its own: it asks all
      yield* underlyingOf().at(C_USDC).pipe(other.node.provide);
      assert.deepStrictEqual(sent(other.node), [4]);
      // at another address, all again
      yield* underlyingOf().at(STEAK).pipe(node.provide);
      assert.deepStrictEqual(sent(node), [4, 1, 4]);
      // the one remembered stops answering: all are asked, and the next one remembered
      answering.set(C_USDC, toFunctionSelector("token()"));
      assert.strictEqual(yield* underlyingOf().at(C_USDC).pipe(node.provide), USDC);
      assert.deepStrictEqual(sent(node), [4, 1, 4, 1, 4]);
      yield* underlyingOf().at(C_USDC).pipe(node.provide);
      assert.deepStrictEqual(sent(node), [4, 1, 4, 1, 4, 1]);
    }),
  );

  it.effect("remembers per chain, for every transport given with it", () =>
    Effect.gen(function* () {
      const [first, second] = [wrappers({ onChain: true }), wrappers({ onChain: true })];
      const underlyingOf = Fn.firstOf(four);
      const layer = Call.caching({});
      yield* underlyingOf().at(C_USDC).pipe(Effect.provide(layer), first.node.provide);
      yield* underlyingOf().at(C_USDC).pipe(Effect.provide(layer), second.node.provide);
      assert.deepStrictEqual([sent(first.node), sent(second.node)], [[4], [1]]);
      // a memory that is not shared remembers apart
      const apart = Call.caching({ shared: false });
      yield* underlyingOf().at(C_USDC).pipe(Effect.provide(apart), second.node.provide);
      assert.deepStrictEqual(sent(second.node), [1, 4]);
    }),
  );

  it.effect("stands alone: its answers stay out of the store (decision 34)", () =>
    Effect.gen(function* () {
      const { node } = wrappers({ onChain: true });
      const entries = new Map<string, string>();
      const asked: Array<string> = [];
      const written: Array<string> = [];
      const store: Call.Store = {
        get: (key) => Effect.sync(() => (asked.push(key), entries.get(key))),
        set: (key, value) => Effect.sync(() => void (written.push(key), entries.set(key, value))),
      };
      const layer = Call.caching({
        store: Effect.succeed(store),
        // whatever a program's rule says
        functions: [Call.rule(Fn.firstOf(four), { store: true })],
      });
      // kept for good, and underlying(), its second function, answers at cUSDC
      const underlyingOf = Fn.firstOf(four, { cache: { timeToLive: "Infinity" } });
      assert.strictEqual(
        yield* underlyingOf().at(C_USDC).pipe(Effect.provide(layer), node.provide),
        USDC,
      );
      assert.deepStrictEqual([asked, written], [[], []]);
      // a plain asset() at that address, kept for good with the store, asks the store, then the
      // node, and reverts as the contract does: nothing of the firstOf was served
      const kept = Fn.rules(asset, { cache: { timeToLive: "Infinity" } });
      const key = `10:${yield* Call.keyOf(kept().at(C_USDC))}`;
      const failed = yield* Effect.flip(kept().at(C_USDC)).pipe(
        Effect.provide(layer),
        node.provide,
      );
      assert.instanceOf(failed, Revert.Unknown);
      assert.deepStrictEqual(asked, [key]);
      // had its bytes been written there, the store would have served them
      entries.set(key, word);
      const served = yield* kept()
        .at(C_USDC)
        .pipe(Effect.provide(Call.caching({ store: Effect.succeed(store) })), node.provide);
      assert.strictEqual(served, USDC);
    }),
  );

  it.effect("keeps its answer apart from its first function's in memory", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const kept = Fn.rules(asset, { cache: { timeToLive: "Infinity" } });
      const underlyingOf = Fn.firstOf([kept, underlying], { cache: { timeToLive: "Infinity" } });
      assert.strictEqual(yield* underlyingOf().at(C_USDC).pipe(node.provide), USDC);
      // the same key, another memory: the plain read is asked, and reverts
      assert.instanceOf(yield* Effect.flip(kept().at(C_USDC)).pipe(node.provide), Revert.Unknown);
      assert.instanceOf(yield* Effect.flip(kept().at(C_USDC)).pipe(node.provide), Revert.Unknown);
      assert.strictEqual(yield* underlyingOf().at(C_USDC).pipe(node.provide), USDC);
      assert.deepStrictEqual(sent(node), [2, 1, 1]);
    }),
  );

  it.effect("keeps no answer and remembers nothing when the program keeps nothing for it", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const underlyingOf = Fn.firstOf(four, { cache: { timeToLive: "Infinity" } });
      const off = (read: Effect.Effect<unknown, unknown, Transport.Transport | Call.Reader>) =>
        read.pipe(Effect.provide(Call.caching(false)), node.provide);
      yield* off(underlyingOf().at(C_USDC));
      yield* off(underlyingOf().at(C_USDC));
      yield* underlyingOf().at(C_USDC).pipe(Call.uncached, node.provide);
      assert.deepStrictEqual(sent(node), [4, 4, 4]);
    }),
  );

  it.effect("shares a read on its way, with no rule: it always has a memory (decision 31)", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        before: () => Effect.yieldNow,
        contract: ({ data }) =>
          data === toFunctionSelector("underlying()") ? word : { revert: "0x" },
      });
      const underlyingOf = Fn.firstOf(four);
      const read = underlyingOf().at(C_USDC);
      yield* Effect.all([read, read, read], { concurrency: "unbounded" }).pipe(
        Effect.provide(Call.direct),
        node.provide,
      );
      // on a reader that merges nothing itself: the four once, for the three reads
      assert.strictEqual(ran(node), 4);
    }),
  );

  it.effect("leaves in the wave and in a Call.all with other reads", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const underlyingOf = Fn.firstOf(four);
      const [found, other] = yield* Call.all([underlyingOf().at(C_USDC), asset().at(STEAK)]).pipe(
        node.provide,
      );
      assert.deepStrictEqual([found, other], [USDC, USDC]);
      assert.deepStrictEqual(sent(node), [5]);
    }),
  );

  it.effect("is optional like any function that reads", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const NOBODY = "0x00000000000000000000000000000000000000aa" as Address.Address;
      const maybe = Fn.optional(Fn.firstOf(four));
      assert.deepStrictEqual(yield* maybe().at(NOBODY).pipe(node.provide), Option.none());
      assert.deepStrictEqual(yield* maybe().at(C_USDC).pipe(node.provide), Option.some(USDC));
    }),
  );

  it.effect("takes the arguments of the first, encoded for each", () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        contract: ({ data }) =>
          data.startsWith(toFunctionSelector("small(uint8)"))
            ? { revert: "0x" }
            : data.length === 74
              ? FakeNode.word(BigInt(`0x${data.slice(10)}`) * 2n)
              : { revert: "0x" },
      });
      const small = Fn.view<[value: number]>()("small", { inputs: [Abi.uint8], output: Abi.uint8 });
      const wide = Fn.view<[value: number]>()("wide", { inputs: [Abi.uint8], output: Abi.uint8 });
      assert.strictEqual(yield* Fn.firstOf([small, wide])(21).at(C_USDC).pipe(node.provide), 42);
    }),
  );

  it("is typed by the union of its functions, and takes functions of the same arguments", () => {
    const underlyingOf = Fn.firstOf(four);
    expectTypeOf(underlyingOf).toEqualTypeOf<
      Fn.Fn<"asset", [], Address.Address, never, "view", never>
    >();
    // @ts-expect-error the functions take the same arguments
    Fn.firstOf([asset, Erc20.balanceOf]);
    // @ts-expect-error a function that writes is sent: nothing is read of it
    Fn.firstOf([asset, Erc20.transfer]);
  });
});
