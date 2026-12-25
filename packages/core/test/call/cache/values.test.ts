import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { encodeAbiParameters } from "viem";
import { Abi, type Address, Call, Erc20, Fn, type Hex } from "../../../src/index.ts";
import * as FakeNode from "../fakeNode.ts";
import { machine, wire } from "./machines.ts";

const AT = "0x00000000000000000000000000000000000000a1" as Address.Address;

/**
 * A function of no argument kept for good, read on a server whose contract answers `answer`,
 * then on a browser that hydrated what the server sent, whose contract answers nothing. Gives
 * both values, what was sent, and the calls of the browser.
 */
const across = <A>(
  fn: Fn.Fn<string, [], A, any, "view", any>,
  answer: Hex.Hex | { revert: Hex.Hex },
) =>
  Effect.gen(function* () {
    const server = machine({ contract: () => answer });
    const [sent, there] = yield* server.run(Call.recorded(fn().at(AT)));
    const browser = machine({ contract: () => ({ revert: "0xdead" }) });
    const here = yield* browser.run(Effect.andThen(Call.hydrate(wire(sent)), fn().at(AT)));
    return { there, here, sent, calls: browser.since().calls };
  });

const forever = { timeToLive: "Infinity" } as const;

describe("values come back the same: the bytes the contract answered travel", () => {
  const cases: ReadonlyArray<readonly [string, Abi.Type<any, any>, unknown]> = [
    ["the largest uint256", Abi.uint256, 2n ** 256n - 1n],
    ["a negative int256", Abi.int256, -(2n ** 200n)],
    [
      "a struct with two bigints",
      Abi.struct({ owner: Abi.address, shares: Abi.uint256, debt: Abi.int256 }),
      { owner: AT, shares: 10n ** 30n, debt: -5n },
    ],
    ["an array of uint256", Abi.array(Abi.uint256), [1n, 2n ** 128n, 0n]],
    ["a string", Abi.string, "USD Coin"],
  ];
  for (const [name, type, value] of cases) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const fn = Fn.view()("read", { inputs: [], output: type, cache: forever });
        const answer = yield* Abi.encode(type, value as never);
        const { there, here, sent, calls } = yield* across(fn, answer);
        assert.deepStrictEqual(there, value);
        assert.deepStrictEqual(here, value);
        assert.deepStrictEqual(Object.values(sent), [{ answer, at: 0 }]);
        assert.strictEqual(calls, 0);
      }),
    );
  }

  it.effect("several outputs", () =>
    Effect.gen(function* () {
      const fn = Fn.view()("reserves", {
        inputs: [],
        outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, last: Abi.uint32 },
        cache: forever,
      });
      const answer = encodeAbiParameters(
        [{ type: "uint112" }, { type: "uint112" }, { type: "uint32" }],
        [5n, 2n ** 100n, 7],
      );
      const { here, calls } = yield* across(fn, answer);
      assert.deepStrictEqual(here, { reserve0: 5n, reserve1: 2n ** 100n, last: 7 });
      assert.strictEqual(calls, 0);
    }),
  );

  it.effect("Fn.optional under a function rule: Some, and None as 0x", () =>
    Effect.gen(function* () {
      const plain = Fn.view()("decimals", { inputs: [], output: Abi.uint8 });
      const fn = Fn.rules(Fn.optional(plain), { cache: { timeToLive: () => "1 hour" } });
      const some = yield* across(
        fn,
        "0x0000000000000000000000000000000000000000000000000000000000000012",
      );
      assert.deepStrictEqual(
        [some.there, some.here, some.calls],
        [Option.some(18), Option.some(18), 0],
      );
      // a revert with no data: what an address with no such function gives
      const none = yield* across(fn, { revert: "0x" });
      assert.deepStrictEqual(
        [none.there, none.here, none.calls],
        [Option.none(), Option.none(), 0],
      );
      assert.deepStrictEqual(
        Object.values(none.sent).map(({ answer }) => answer),
        ["0x"],
      );
    }),
  );

  it.effect("a Fn.optional of a Fn.optional", () =>
    Effect.gen(function* () {
      const plain = Fn.view()("decimals", { inputs: [], output: Abi.uint8, cache: forever });
      const fn = Fn.optional(Fn.optional(plain));
      const { there, here, calls } = yield* across(fn, FakeNode.word(6));
      assert.deepStrictEqual(there, Option.some(Option.some(6)));
      assert.deepStrictEqual(here, there);
      assert.strictEqual(calls, 0);
    }),
  );

  it.effect(
    "Fn.optional of a type that decodes to an Option: Some(None) travels as its word, not as 0x, and Some(Some) travels",
    () =>
      Effect.gen(function* () {
        // 0 is no value: an `Option` of the program's own, under `Fn.optional`'s
        const maybe = Abi.uint256.pipe(
          Abi.map({
            decode: (value: bigint) => (value === 0n ? Option.none() : Option.some(value)),
            encode: (value: Option.Option<bigint>) => Option.getOrElse(value, () => 0n),
          }),
        );
        const plain = Fn.view()("price", { inputs: [], output: maybe, cache: forever });
        const fn = Fn.optional(plain);
        const zero = yield* across(fn, FakeNode.word(0));
        assert.deepStrictEqual(zero.there, Option.some(Option.none()));
        assert.deepStrictEqual(zero.here, zero.there);
        assert.deepStrictEqual(Object.values(zero.sent), [{ answer: FakeNode.word(0), at: 0 }]);
        assert.strictEqual(zero.calls, 0);
        const five = yield* across(fn, FakeNode.word(5));
        assert.deepStrictEqual(five.there, Option.some(Option.some(5n)));
        assert.deepStrictEqual(five.here, five.there);
        assert.deepStrictEqual(Object.values(five.sent), [{ answer: FakeNode.word(5), at: 0 }]);
        assert.strictEqual(five.calls, 0);
      }),
  );

  it.effect("a function with no outputs travels as 0x", () =>
    Effect.gen(function* () {
      const fn = Fn.view()("ping", { inputs: [], cache: forever });
      const { there, here, sent, calls } = yield* across(fn, "0x");
      assert.isUndefined(there);
      assert.isUndefined(here);
      assert.deepStrictEqual(Object.values(sent), [{ answer: "0x", at: 0 }]);
      assert.strictEqual(calls, 0);
    }),
  );

  it.effect("Erc20.symbol of a token that answers bytes32 travels as a string", () =>
    Effect.gen(function* () {
      // MKR's symbol(), as `cast call` gives it on mainnet
      const mkr: Hex.Hex = "0x4d4b520000000000000000000000000000000000000000000000000000000000";
      const symbol = () => Erc20.symbol().at(AT);
      const server = machine({ contract: () => mkr });
      const [sent, there] = yield* server.run(Call.recorded(symbol()));
      assert.strictEqual(there, "MKR");
      assert.deepStrictEqual(Object.values(sent), [
        { answer: encodeAbiParameters([{ type: "string" }], ["MKR"]), at: 0, until: 86_400_000 },
      ]);
      const browser = machine({ contract: () => ({ revert: "0x" }) });
      assert.strictEqual(
        yield* browser.run(Effect.andThen(Call.hydrate(wire(sent)), symbol())),
        "MKR",
      );
      assert.strictEqual(browser.since().calls, 0);
    }),
  );

  it.effect(
    "an Abi.oneOf holding what its first type does not encode is skipped: the browser asks",
    () =>
      Effect.gen(function* () {
        const fn = Fn.view()("either", {
          inputs: [],
          output: Abi.oneOf(Abi.string, Abi.uint256),
          cache: forever,
        });
        const server = machine({ contract: () => FakeNode.word(42) });
        const [sent, there] = yield* server.run(Call.recorded(fn().at(AT)));
        assert.strictEqual(there, 42n);
        assert.deepStrictEqual(sent, {});
        const browser = machine({ contract: () => FakeNode.word(42) });
        const here = yield* browser.run(Effect.andThen(Call.hydrate(wire(sent)), fn().at(AT)));
        assert.strictEqual(here, 42n);
        assert.strictEqual(browser.since().calls, 1);
      }),
  );
});
