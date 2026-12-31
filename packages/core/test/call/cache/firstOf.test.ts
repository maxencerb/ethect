import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, Option, Result, type Scope } from "effect";
import { toFunctionSelector } from "viem";
import {
  Abi,
  type Address,
  Call,
  Eip1193,
  Erc20,
  Err,
  Fn,
  Revert,
  TransportError,
  Transport,
  type Hex,
} from "../../../src/index.ts";
import { register } from "../../../src/internal/chain.ts";
import { TestWallet } from "../../../src/testing.ts";
import { chain, multicall3 } from "../../harness/chains.ts";
import { callsOf } from "../aggregates.ts";
import * as FakeNode from "../fakeNode.ts";

type Node = ReturnType<typeof FakeNode.make>;

/** The calls each `eth_call` the node got carried: an aggregate's, or 1 for a call of its own. */
const sent = (node: Node) => callsOf(node).map(({ calls }) => calls?.length ?? 1);

/** How many calls the node ran, in all. */
const ran = (node: Node) => sent(node).reduce((a, b) => a + b, 0);

// The asset under a wrapper, four ways.
const asset = Fn.view("asset", { outputs: Abi.address }); // ERC-4626
const underlying = Fn.view("underlying", { outputs: Abi.address }); // Compound
const UNDERLYING_ASSET_ADDRESS = Fn.view("UNDERLYING_ASSET_ADDRESS", {
  outputs: Abi.address,
}); // Aave
const token = Fn.view("token", { outputs: Abi.address }); // Yearn v2
const four = [asset, underlying, UNDERLYING_ASSET_ADDRESS, token] as const;

const C_USDC = "0x39aa39c021dfbae8fac545936693ac917d5e7563" as Address.Address;
const STEAK = "0xbeef01735c132ada46aa9aa4c54623caa92a64cb" as Address.Address;
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address;
const word = `0x${USDC.slice(2).padStart(64, "0")}` as const;
const TOKEN_ADDRESS = "0x00000000000000000000000000000000000000bb" as Address.Address;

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
      const count = Fn.view("count", { outputs: Abi.uint256 });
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

  it.effect("when none answers, names the function whose failure it is", () =>
    Effect.gen(function* () {
      const NOBODY = "0x00000000000000000000000000000000000000aa" as Address.Address;
      const Paused = Err.make("Paused");
      const owned = Fn.view<[owner: Address.Address]>();
      const held = owned("held", { inputs: [Abi.address], outputs: Abi.uint256 });
      const kept = owned("kept", { inputs: [Abi.address], outputs: Abi.uint256, errors: [Paused] });
      const either = Fn.firstOf([held, kept]);
      const asks = [
        either,
        Fn.firstOf([held, kept], { ask: "inTurn" }),
        Fn.firstOf([held, kept], { cache: { timeToLive: "1 minute" } }),
        // one among another's
        Fn.firstOf([held, either]),
      ];
      const failing = (answer: Hex.Hex | { readonly revert: Hex.Hex }) =>
        FakeNode.make({
          contract: ({ data }) => (data.startsWith(kept.selector) ? answer : { revert: "0x" }),
        });
      const call = { to: NOBODY, function: "kept", args: [USDC] };
      for (const fn of asks) {
        for (const read of [fn(USDC).at(NOBODY), fn(USDC).at(NOBODY).pipe(Call.uncached)]) {
          const paused = yield* Effect.flip(read).pipe(
            failing({ revert: Paused.selector }).provide,
          );
          assert.strictEqual(paused.message, `kept(${USDC}) at ${NOBODY} reverted: Paused()`);
          assert.deepStrictEqual(Call.callOf(paused), Option.some(call));
          // it answers, with nothing in it
          const silent = yield* Effect.flip(read).pipe(failing("0x").provide);
          assert.match(silent.message, /^kept: it returned no data/);
          assert.deepStrictEqual(Call.callOf(silent), Option.some(call));
        }
      }
    }),
  );

  it.effect("a type of your own that refuses the arguments of the next fails with its error", () =>
    Effect.gen(function* () {
      const mine = { _tag: "NotListed" as const };
      const Listed = Abi.address.pipe(
        Abi.mapOrFail({
          decode: (address: Address.Address) => Result.succeed(address),
          encode: (_address: Address.Address): Result.Result<Address.Address, typeof mine> =>
            Result.fail(mine),
        }),
      );
      const owned = Fn.view<[owner: Address.Address]>();
      const held = owned("held", { inputs: [Abi.address], outputs: Abi.uint256 });
      const listed = owned("listed", { inputs: [Listed], outputs: Abi.uint256 });
      const { node } = wrappers();
      const error = yield* Effect.flip(Fn.firstOf([held, listed])(USDC).at(C_USDC)).pipe(
        node.provide,
      );
      assert.strictEqual<unknown>(error, mine);
    }),
  );

  it.effect("when none answers, never reads the last one's bytes with another's type", () =>
    Effect.gen(function* () {
      // b reverts with no data; a answers a word that is no address
      const b = Fn.view("b", { outputs: Abi.bytes32 });
      const a = Fn.view("a", { outputs: Abi.address });
      const ff = `0x${"ff".repeat(32)}` as Hex.Hex;
      const node = FakeNode.make({
        contract: ({ data }) => (data === toFunctionSelector("a()") ? ff : { revert: "0x" }),
      });
      const fails = <A, E>(read: Effect.Effect<A, E, Transport.Transport | Call.Reader>) =>
        Effect.map(Effect.flip(read.pipe(node.provide)), (failed) => {
          assert.instanceOf(failed, Abi.Error);
          assert.include((failed as Abi.Error).message, "address");
        });
      yield* fails(a().at(TOKEN_ADDRESS));
      yield* fails(Fn.firstOf([b, a])().at(TOKEN_ADDRESS));
      yield* fails(Fn.firstOf([b, a], { ask: "inTurn" })().at(TOKEN_ADDRESS));
      yield* fails(Fn.optional(Fn.firstOf([b, a]))().at(TOKEN_ADDRESS));
      yield* fails(Fn.firstOf([b, a])().at(TOKEN_ADDRESS).pipe(Call.uncached));
      const [result] = yield* Call.all([Fn.firstOf([b, a])().at(TOKEN_ADDRESS)], {
        mode: "result",
      }).pipe(node.provide);
      assert.isTrue(Result.isFailure(result!));
      // a failure is not kept: the second read asks again
      const kept = Fn.firstOf([b, a], { cache: { timeToLive: "Infinity" } });
      yield* fails(kept().at(TOKEN_ADDRESS));
      const before = ran(node);
      yield* fails(kept().at(TOKEN_ADDRESS));
      assert.isAbove(ran(node), before);
      // bytes a program has are no answer of anyone: the first they fit reads them
      assert.strictEqual(yield* Fn.decodeOutput(Fn.firstOf([b, a]), ff), ff);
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

  it.effect("forgets the one that answered when none answers any more", () =>
    Effect.gen(function* () {
      const { node, answering } = wrappers();
      const underlyingOf = Fn.firstOf(four);
      const read = underlyingOf().at(C_USDC).pipe(node.provide);
      yield* read;
      answering.delete(C_USDC);
      assert.isTrue(Result.isFailure(yield* Effect.result(read)));
      assert.deepStrictEqual(sent(node), [4, 1, 4]);
      // nobody is remembered: the four are asked at once, with no request to one alone before
      assert.isTrue(Result.isFailure(yield* Effect.result(read)));
      assert.deepStrictEqual(sent(node), [4, 1, 4, 4]);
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

  it.effect("stands alone: its answers stay out of the store, its key its first function's", () =>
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
      const key = `10:${yield* Call.cacheKey(kept().at(C_USDC))}`;
      const failed = yield* Effect.flip(kept().at(C_USDC)).pipe(
        Effect.provide(layer),
        node.provide,
      );
      assert.instanceOf(failed, Revert.Unknown);
      assert.deepStrictEqual(asked, [key]);
      // had its bytes been written there, the store would have served them
      entries.set(key, `0:${word}`);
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

  it.effect("shares a read on its way, with no rule: it always has a memory", () =>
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
      const small = Fn.view<[value: number]>()("small", {
        inputs: [Abi.uint8],
        outputs: Abi.uint8,
      });
      const wide = Fn.view<[value: number]>()("wide", { inputs: [Abi.uint8], outputs: Abi.uint8 });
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

describe("Fn.firstOf asks each function as itself", () => {
  it.effect("with its own gas: two of 2,000,000 leave apart under a maxGas of 3,000,000", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const heavy = (name: string) => Fn.view(name, { outputs: Abi.address, gas: 2_000_000n });
      const either = Fn.firstOf([heavy("asset"), heavy("underlying")]);
      const read = either()
        .at(C_USDC)
        .pipe(Effect.provide(Call.batching({ maxGas: 3_000_000n })));
      assert.strictEqual(yield* read.pipe(node.provide), USDC);
      assert.deepStrictEqual(sent(node), [1, 1]);
    }),
  );

  it.effect("so a Fn.firstOf among them answers where its own functions do", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const nested = Fn.firstOf([Fn.firstOf([asset, underlying]), token]);
      assert.strictEqual(yield* nested().at(C_USDC).pipe(node.provide), USDC);
    }),
  );

  it.effect("so a Fn.optional among them always answers: its None wins", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      const first = Fn.firstOf([Fn.optional(asset), underlying]);
      // asset() reverts with no data at cUSDC: None, though underlying() answers
      assert.deepStrictEqual(yield* first().at(C_USDC).pipe(node.provide), Option.none());
    }),
  );

  it.effect("Fn.optional of it gives None at an address with no code", () =>
    Effect.gen(function* () {
      // no code: every call answers no bytes, and reverts nothing
      const node = FakeNode.make({ contract: () => "0x" });
      const maybe = Fn.optional(Fn.firstOf(four));
      assert.deepStrictEqual(yield* maybe().at(C_USDC).pipe(node.provide), Option.none());
      // and without Fn.optional, the last says why
      const failed = yield* Effect.flip(Fn.firstOf(four)().at(C_USDC)).pipe(node.provide);
      assert.instanceOf(failed, Abi.Error);
      assert.include(failed.message, "token");
    }),
  );

  it.effect(
    "Fn.decodeOutput reads the bytes a node answered, with the first function they fit",
    () =>
      Effect.gen(function* () {
        const n2 = Fn.view("pair", { outputs: Abi.tuple([Abi.uint256, Abi.uint256]) });
        const n1 = Fn.view("one", { outputs: Abi.uint256 });
        const either = Fn.firstOf([n2, n1]);
        const pair = `${FakeNode.word(2n ** 248n)}${FakeNode.word(5n).slice(2)}` as Hex.Hex;
        assert.deepStrictEqual(yield* Fn.decodeOutput(either, pair), [2n ** 248n, 5n]);
        // one word fits only the second
        assert.strictEqual(yield* Fn.decodeOutput(either, FakeNode.word(7n)), 7n);
        // nothing fits: as the last fails
        const failed = yield* Effect.flip(Fn.decodeOutput(either, "0x01"));
        assert.include(failed.message, "one");
        // a read of it gives the answer of the one that answered, though it fits the first
        const node = FakeNode.make({
          contract: ({ data }) => (data === toFunctionSelector("one()") ? pair : { revert: "0x" }),
        });
        assert.strictEqual(yield* either().at(C_USDC).pipe(node.provide), 2n ** 248n);
        // inside a Fn.firstOf, it marks its own: both read back
        const nested = Fn.firstOf([Fn.firstOf([n2, n1]), n1]);
        assert.strictEqual(yield* nested().at(C_USDC).pipe(node.provide), 2n ** 248n);
      }),
  );

  it.effect("text that is no bytes is a failure of Fn.decodeOutput, whatever it ends with", () =>
    Effect.gen(function* () {
      for (const end of [":99", ":-1", ":1.5", ":x", ":length", ":"]) {
        const failed = yield* Effect.flip(
          Fn.decodeOutput(Fn.firstOf(four), `0x01${end}` as Hex.Hex),
        );
        assert.strictEqual(failed._tag, "AbiError", end);
      }
    }),
  );

  it.effect("a function it cannot encode for fails the read with that failure", () =>
    Effect.gen(function* () {
      const { node } = wrappers();
      // refused by the types; given anyway, the failure to encode is the read's
      const wrong = Fn.firstOf([Erc20.balanceOf, Erc20.totalSupply] as never) as unknown as (
        owner: Address.Address,
      ) => Fn.Data<bigint, never, "view", never>;
      const failed = yield* Effect.flip(wrong(USDC).at(C_USDC)).pipe(node.provide);
      assert.instanceOf(failed, Abi.Error);
      assert.include(failed.message, "takes 0 values, not 1");
    }),
  );

  it.effect('under "together", the first in order wins when several answer', () =>
    Effect.gen(function* () {
      const node = FakeNode.make({
        contract: ({ data }) =>
          data === toFunctionSelector("asset()")
            ? word
            : data === toFunctionSelector("underlying()")
              ? `0x${"00".repeat(12)}${"11".repeat(20)}`
              : { revert: "0x" },
      });
      assert.strictEqual(
        yield* Fn.firstOf([asset, underlying])().at(C_USDC).pipe(node.provide),
        USDC,
      );
      assert.strictEqual(
        yield* Fn.firstOf([underlying, asset])().at(C_USDC).pipe(node.provide),
        `0x${"11".repeat(20)}`,
      );
    }),
  );

  it.effect(
    'under "together", a failure of the node on one call fails the read, though a later one answers',
    () =>
      Effect.gen(function* () {
        const node = FakeNode.make({
          contract: ({ data }) =>
            data === toFunctionSelector("underlying()") ? word : { revert: "0x" },
        });
        // on Call.direct each function is a request: asset()'s fails as a node fails
        const failingFirst = Layer.unwrap(
          Effect.gen(function* () {
            const inner = yield* Call.Reader;
            return Call.reader({
              call: (request) =>
                request.data === toFunctionSelector("asset()")
                  ? Effect.fail(
                      new TransportError.TransportError({
                        reason: { _tag: "Unreachable" },
                        message: "The node cannot be reached",
                      }),
                    )
                  : inner.call(request),
            });
          }),
        ).pipe(Layer.provide(Call.direct));
        const failed = yield* Effect.flip(Fn.firstOf([asset, underlying])().at(C_USDC)).pipe(
          Effect.provide(failingFirst),
          node.provide,
        );
        assert.instanceOf(failed, TransportError.TransportError);
      }),
  );

  it.effect('"inTurn" with none answering fails with the last one\'s failure', () =>
    Effect.gen(function* () {
      // each reverts with data of its own
      const node = FakeNode.make({
        contract: ({ data }) => ({ revert: `0x${data.slice(2, 10)}` as Hex.Hex }),
      });
      const failed = yield* Effect.flip(
        Fn.firstOf([asset, underlying, token], { ask: "inTurn" })().at(C_USDC),
      ).pipe(node.provide);
      assert.instanceOf(failed, Revert.Unknown);
      assert.strictEqual((failed as Revert.Unknown).data, toFunctionSelector("token()"));
    }),
  );

  it.effect("remembers at most as many addresses as its memory keeps", () =>
    Effect.gen(function* () {
      const { node, answering } = wrappers();
      const wrappersAt = [
        "0x0000000000000000000000000000000000000b01",
        "0x0000000000000000000000000000000000000b02",
        "0x0000000000000000000000000000000000000b03",
      ] as unknown as ReadonlyArray<Address.Address>;
      for (const at of wrappersAt) answering.set(at, toFunctionSelector("token()"));
      const underlyingOf = Fn.firstOf(four, { cache: { capacity: 2, timeToLive: 0 } });
      const read = (at: Address.Address) => underlyingOf().at(at);
      yield* Effect.gen(function* () {
        // the first two remembered: each asked alone again
        yield* read(wrappersAt[0]!);
        yield* read(wrappersAt[1]!);
        yield* read(wrappersAt[0]!);
        assert.deepStrictEqual(sent(node), [4, 4, 1]);
        // a third: the second, used the longest ago, leaves; the first stays
        yield* read(wrappersAt[2]!);
        yield* read(wrappersAt[0]!);
        yield* read(wrappersAt[1]!);
        assert.deepStrictEqual(sent(node), [4, 4, 1, 4, 1, 4]);
      }).pipe(node.provide);
    }),
  );

  it.effect("remembers nothing under a capacity of 0, its own or the program's", () =>
    Effect.gen(function* () {
      const none = Fn.firstOf([asset, underlying], { cache: { capacity: 0, timeToLive: 0 } });
      const first = wrappers();
      yield* thrice(none().at(C_USDC)).pipe(first.node.provide);
      assert.deepStrictEqual(sent(first.node), [2, 2, 2]);
      const second = wrappers();
      const plain = Fn.firstOf([asset, underlying]);
      yield* thrice(plain().at(C_USDC)).pipe(
        Effect.provide(Call.caching({ capacity: 0 })),
        second.node.provide,
      );
      assert.deepStrictEqual(sent(second.node), [2, 2, 2]);
    }),
  );

  it.effect(
    "remembers nothing on a wallet given for no chain: after a silent switch, all asked",
    () =>
      Effect.gen(function* () {
        const one = wrappers();
        const other = wrappers();
        // on the other chain, cUSDC answers token() only
        other.answering.set(C_USDC, toFunctionSelector("token()"));
        const current = { node: one.node };
        const wallet = yield* walletOver(current);
        const underlyingOf = Fn.firstOf(four, { ask: "inTurn" });
        yield* Effect.gen(function* () {
          assert.strictEqual(yield* underlyingOf().at(C_USDC), USDC);
          assert.deepStrictEqual(sent(one.node), [1, 1]);
          current.node = other.node;
          assert.strictEqual(yield* underlyingOf().at(C_USDC), USDC);
          // asked from the first again, not underlying() alone
          assert.deepStrictEqual(sent(other.node), [1, 1, 1, 1]);
        }).pipe(Effect.provide(Eip1193.layer(wallet)));
      }).pipe(Effect.scoped),
  );
});

const account = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" as Address.Address;

/** The test wallet over the node `current` says, read each time: its user can switch it. */
const walletOver = (current: { node: Node }): Effect.Effect<Eip1193.Provider, never, Scope.Scope> =>
  TestWallet.make({ accounts: [account] }).pipe(
    Effect.map(({ provider }) => provider),
    Effect.provideService(
      Transport.Transport,
      Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() => current.node.transport.request(method, params)),
      }),
    ),
  );
