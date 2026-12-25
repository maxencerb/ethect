import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeErrorResult, encodeFunctionData, parseAbi, toFunctionSelector } from "viem";
import { Abi, type Address, Call, Err, Ev, Fn, type Hex, Revert } from "../../../src/index.ts";
import * as Reader from "../../call/fakeReader.ts";
import { shapeOf } from "./shape.ts";

const alice = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address.Address;
const CONTRACT = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;

/** A reader that answers every call with the revert data of an error. */
const reverting = (data: Hex.Hex) =>
  Reader.make(() =>
    Effect.fail(new Revert.Unknown({ selector: data.slice(0, 10) as Hex.Hex, data })),
  );

// forge writes in the ABI of a contract the events its libraries emit and the errors they revert
// with: an event and an error of one name, which Solidity refuses in one contract, are there.
const forge = [
  "function f(uint256 amount) view returns (uint256)",
  "event Moved(uint256 amount)",
  "error Moved()",
] as const;

const forgeJson = [
  {
    type: "function",
    name: "f",
    stateMutability: "view",
    inputs: [{ name: "amount", type: "uint256", internalType: "uint256" }],
    outputs: [{ name: "", type: "uint256", internalType: "uint256" }],
  },
  {
    type: "event",
    name: "Moved",
    anonymous: false,
    inputs: [{ name: "amount", type: "uint256", indexed: false, internalType: "uint256" }],
  },
  { type: "error", name: "Moved", inputs: [] },
] as const;

// ABIs merged: a function, an event and an error of one name, and functions that share it.
const merged = [
  "function Moved()",
  "function Moved(uint256 amount) view returns (uint256)",
  "event Moved(uint256 amount)",
  "error Moved()",
  "function set(uint256 value)",
  "function set(address owner)",
] as const;

const contracts = {
  forge: { parsed: Abi.parse(forge), fromJson: Abi.fromJson(forgeJson) },
  merged: { parsed: Abi.parse(merged), fromJson: Abi.fromJson(parseAbi(merged)) },
};

describe("a name that a function, an event or an error share", () => {
  it("is the same rule for a list of signatures and for a JSON ABI", () => {
    expectTypeOf(contracts.forge.fromJson).toEqualTypeOf(contracts.forge.parsed);
    expectTypeOf(contracts.merged.fromJson).toEqualTypeOf(contracts.merged.parsed);
    assert.deepStrictEqual(shapeOf(contracts.forge.fromJson), shapeOf(contracts.forge.parsed));
    assert.deepStrictEqual(shapeOf(contracts.merged.fromJson), shapeOf(contracts.merged.parsed));
  });

  describe.each([
    ["Abi.parse", "parsed"],
    ["Abi.fromJson", "fromJson"],
  ] as const)("from %s", (_, from) => {
    const Forge = contracts.forge[from];
    const Merged = contracts.merged[from];

    it("is none of theirs: each is under its kind and its signature, and nothing throws", () => {
      assert.sameMembers(Object.keys(Forge), ["f", "event Moved(uint256)", "error Moved()"]);
      assert.isFalse(Object.hasOwn(Forge, "Moved"));
      assert.isTrue(Ev.isEv(Forge["event Moved(uint256)"]));
      assert.isTrue(Err.isErr(Forge["error Moved()"]));
      assert.isFalse(Ev.isEv(Forge["error Moved()"]));
      assert.strictEqual(Forge["event Moved(uint256)"].signature, "Moved(uint256)");
      assert.strictEqual(Forge["error Moved()"].selector, toFunctionSelector("Moved()"));
    });

    it("functions of that name are each under `function` and their signature, and none is under the name", () => {
      assert.sameMembers(Object.keys(Merged), [
        "function Moved()",
        "function Moved(uint256)",
        "event Moved(uint256)",
        "error Moved()",
        "set",
        "set(uint256)",
        "set(address)",
      ]);
      for (const key of ["Moved", "Moved()", "Moved(uint256)"]) {
        assert.isFalse(Object.hasOwn(Merged, key), key);
      }
      const moved = Merged["function Moved(uint256)"];
      assert.isTrue(Fn.isFn(moved));
      assert.strictEqual(moved.signature, "Moved(uint256)");
      const data = moved(1n);
      assert.strictEqual(data.fn, moved);
      assert.deepStrictEqual(data.args, [1n]);
      assert.strictEqual(Merged["function Moved()"].selector, toFunctionSelector("Moved()"));
    });

    it.effect(
      "a name that does not clash keeps its rule: one function for all, each under its signature",
      () =>
        Effect.gen(function* () {
          assert.strictEqual(Merged.set(1n).fn, Merged["set(uint256)"]);
          assert.strictEqual(Merged.set(alice).fn, Merged["set(address)"]);
          assert.isFalse(Fn.isFn(Merged.set));
          assert.strictEqual(
            yield* Fn.encodeCall(Merged.set(alice)),
            encodeFunctionData({ abi: parseAbi(merged), functionName: "set", args: [alice] }),
          );
        }),
    );

    it.effect(
      "the error is still a failure of every function, and decodes what it reverts with",
      () =>
        Effect.gen(function* () {
          const Moved = Forge["error Moved()"];
          const call = Forge(CONTRACT).f(1n);
          assert.deepStrictEqual([...Err.of([call])], [Moved]);
          const data = encodeErrorResult({ abi: parseAbi(forge), errorName: "Moved" });
          const failure = yield* reverting(data).provide(Effect.flip(call));
          assert.instanceOf(failure, Moved);
          const caught = yield* reverting(data).provide(
            call.pipe(Effect.catchTag("Moved", (error) => Effect.succeed(error._tag))),
          );
          assert.strictEqual(caught, "Moved");
          // and of each function of the name it shares
          const moved = Merged["function Moved(uint256)"](1n).at(CONTRACT);
          assert.deepStrictEqual([...Err.of([moved])], [Merged["error Moved()"]]);
          const revert = yield* reverting(data).provide(Effect.flip(moved));
          assert.instanceOf(revert, Merged["error Moved()"]);
        }),
    );
  });

  it("the types say so: the name holds nothing, and the error is a failure of every function", () => {
    const Forge = Abi.parse(forge);
    type Moved = InstanceType<(typeof Forge)["error Moved()"]>;
    expectTypeOf<keyof typeof Forge>().toEqualTypeOf<
      "f" | "event Moved(uint256)" | "error Moved()"
    >();
    expectTypeOf(Forge.f).toEqualTypeOf<Fn.Fn<"f", [bigint], bigint, Moved, "view">>();
    expectTypeOf(Forge["event Moved(uint256)"]).toExtend<Ev.Any>();
    expectTypeOf<
      InstanceType<(typeof Forge)["event Moved(uint256)"]>["amount"]
    >().toEqualTypeOf<bigint>();
    expectTypeOf<Moved["_tag"]>().toEqualTypeOf<"Moved">();
    const read = Forge(CONTRACT).f(1n);
    expectTypeOf<Effect.Error<typeof read>>().toEqualTypeOf<Moved | Call.Error>();
    // @ts-expect-error the name is none of theirs
    void (() => Forge.Moved);
    // @ts-expect-error nor in the contract of the JSON ABI
    void (() => contracts.forge.fromJson.Moved);

    const Merged = Abi.parse(merged);
    type Shared = InstanceType<(typeof Merged)["error Moved()"]>;
    expectTypeOf<keyof typeof Merged>().toEqualTypeOf<
      | "function Moved()"
      | "function Moved(uint256)"
      | "event Moved(uint256)"
      | "error Moved()"
      | "set"
      | "set(uint256)"
      | "set(address)"
    >();
    expectTypeOf(Merged["function Moved(uint256)"]).toEqualTypeOf<
      Fn.Fn<"Moved", [bigint], bigint, Shared, "view">
    >();
    expectTypeOf(Merged.set).parameters.toEqualTypeOf<[bigint] | [Address.Address]>();
    // @ts-expect-error the name is none of theirs
    void (() => Merged.Moved);
    // @ts-expect-error nor is a signature without its kind
    void (() => Merged["Moved(uint256)"]);
  });
});

// `await` calls what is under `then`: a definition there would make the record thenable.
const thenables = {
  function: ["function then(uint256 amount)", "function f()"],
  overloaded: ["function then()", "function then(uint256 amount)", "function f()"],
  event: ["event then(uint256 amount)", "function f()"],
  error: ["error then()", "function f()"],
} as const;

// Each, what it is said to be, and the keys of its contract.
const named = [
  ["a function", thenables.function, ["function then(uint256)", "f"]],
  ["several functions", thenables.overloaded, ["function then()", "function then(uint256)", "f"]],
  ["an event", thenables.event, ["event then(uint256)", "f"]],
  ["an error", thenables.error, ["error then()", "f"]],
] as const;

describe("a definition named then", () => {
  describe.each(named)("%s", (_, signatures, keys) => {
    it.each([
      ["Abi.parse", Abi.parse(signatures)],
      ["Abi.fromJson", Abi.fromJson(parseAbi(signatures))],
    ] as const)(
      "from %s, is under its kind and its signature, and the record is no thenable",
      async (_, contract) => {
        assert.sameMembers(Object.keys(contract), [...keys]);
        assert.isFalse("then" in contract);
        assert.strictEqual(await Promise.resolve(contract), contract);
      },
    );
  });

  it("is the same rule for a list of signatures and for a JSON ABI", () => {
    for (const signatures of Object.values(thenables)) {
      assert.deepStrictEqual(
        shapeOf(Abi.fromJson(parseAbi(signatures))),
        shapeOf(Abi.parse(signatures)),
      );
    }
  });

  it.effect(
    "as a function, it gives its data; as an error, it is a failure of every function",
    () =>
      Effect.gen(function* () {
        const Thenable = Abi.parse(thenables.function);
        const then = Thenable["function then(uint256)"];
        assert.strictEqual(then.name, "then");
        assert.strictEqual(then(1n).fn, then);
        assert.deepStrictEqual(then(1n).args, [1n]);
        assert.strictEqual(
          yield* Fn.encodeCall(then(1n)),
          encodeFunctionData({
            abi: parseAbi(thenables.function),
            functionName: "then",
            args: [1n],
          }),
        );
        const Failing = Abi.parse(thenables.error);
        assert.deepStrictEqual(
          [...Err.of([{ to: CONTRACT, data: Failing.f() }])],
          [Failing["error then()"]],
        );
      }),
  );

  it("the types say so: nothing is under then, and awaiting the record gives the record", () => {
    const Thenable = Abi.parse(thenables.function);
    expectTypeOf<keyof typeof Thenable>().toEqualTypeOf<"function then(uint256)" | "f">();
    expectTypeOf(Thenable["function then(uint256)"]).toEqualTypeOf<
      Fn.Fn<"then", [bigint], void, never, "nonpayable">
    >();
    expectTypeOf<Awaited<typeof Thenable>>().toEqualTypeOf<typeof Thenable>();
    // @ts-expect-error nothing is under then
    void (() => Thenable.then);

    const Overloaded = Abi.fromJson(parseAbi(thenables.overloaded));
    expectTypeOf<keyof typeof Overloaded>().toEqualTypeOf<
      "function then()" | "function then(uint256)" | "f"
    >();
    expectTypeOf<Awaited<typeof Overloaded>>().toEqualTypeOf<typeof Overloaded>();
    // @ts-expect-error nothing is under then
    void (() => Overloaded.then);

    const Event = Abi.parse(thenables.event);
    expectTypeOf<keyof typeof Event>().toEqualTypeOf<"event then(uint256)" | "f">();
    expectTypeOf(Event["event then(uint256)"]).toExtend<Ev.Any>();

    const Failing = Abi.fromJson(parseAbi(thenables.error));
    expectTypeOf<keyof typeof Failing>().toEqualTypeOf<"error then()" | "f">();
    expectTypeOf(Failing.f).toEqualTypeOf<
      Fn.Fn<"f", [], void, InstanceType<(typeof Failing)["error then()"]>, "nonpayable">
    >();
    expectTypeOf<Awaited<typeof Failing>>().toEqualTypeOf<typeof Failing>();
  });
});
