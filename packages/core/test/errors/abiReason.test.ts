/**
 * The `reason` of an `AbiError`, by who raises it: what a program matches on is the same wherever
 * the value was refused, through a struct, a function, an event, an error or a Schema.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import { Abi, type Address, Call, Contract, Erc20, Err, Ev, Fn } from "../../src/index.ts";
import { UserOperation } from "../../src/erc4337.ts";
import { MULTICALL3 } from "../../src/internal/addresses.ts";
import * as Multicall3 from "../../src/call/batching/multicall3.ts";
import * as FakeReader from "../call/fakeReader.ts";
import { operation } from "../erc4337/operations.ts";
import { words } from "../abi/words.ts";

type Tag = Abi.Error["reason"]["_tag"];

const USER = `0x${"11".repeat(20)}` as Address.Address;
/** What JavaScript or a form gives where the types say something else. */
const wrong = (value: unknown) => value as never;

const Order = Abi.struct({ id: Abi.uint256, sizes: Abi.array(Abi.uint8), owner: Abi.address });
const order = { id: 1n, sizes: [1], owner: USER };
const Amount = Abi.uint256.pipe(Abi.schema, Schema.brand("Amount"), Abi.fromSchema);
const Line = Abi.fromSchema(
  Abi.schema(Order).check(Schema.makeFilter((line) => line.id > 0n || "an id is above zero")),
);
const transfer = Fn.nonpayable("transfer", { inputs: [Abi.address, Abi.uint256] });
const balanceOf = Fn.view("balanceOf", { inputs: [Abi.address], outputs: Abi.uint256 });
class Sent extends Ev.make("Sent", { to: Abi.indexed(Abi.address), size: Abi.uint8 }) {}
class TooBig extends Err.make("TooBig", { size: Abi.uint8 }) {}
const Unreadable = Contract.make(
  Abi.fromJson([{ type: "function", name: "odd", inputs: [{ type: "uint7" }] }]),
);
const lineOf = Fn.view("lineOf", { inputs: [Abi.uint256], outputs: Line });
/** The bytes of an `Order` whose id is 0, which a `Line` refuses. */
const noId = Effect.runSync(Abi.encode(Order, { ...order, id: 0n }));
const Small = Abi.fromSchema(Abi.schema(Abi.uint8).check(Schema.isLessThanOrEqualTo(100)));
/** One word that is no text: a token of before strings would give text in 32 bytes. */
const noText = words("ff".repeat(32));
const symbol = Erc20(MULTICALL3).symbol();
const silent = FakeReader.make(() => "0x");
const big = 1n << 256n;

const failures: ReadonlyArray<readonly [Tag, string, Effect.Effect<unknown, unknown>]> = [
  ["OutOfRange", "a wide integer", Abi.encode(Abi.uint256, big)],
  ["OutOfRange", "a negative one", Abi.encode(Abi.uint256, -1n)],
  ["OutOfRange", "a narrow one", Abi.encode(Abi.uint8, 256)],
  ["OutOfRange", "in a struct", Abi.encode(Order, { ...order, sizes: [1, 256] })],
  ["OutOfRange", "of a type of a Schema", Abi.encode(Amount, wrong(big))],
  ["OutOfRange", "in a Schema of a struct", Abi.encode(Line, { ...order, sizes: [1, 256] })],
  ["OutOfRange", "an argument", Fn.encodeCall(transfer(USER, big))],
  ["OutOfRange", "a result", Fn.encodeOutput(balanceOf, big)],
  ["OutOfRange", "a field of an event", Ev.encode(Sent, { to: USER, size: 256 })],
  ["OutOfRange", "a field of an error", Err.encode(new TooBig({ size: 256 }))],
  ["OutOfRange", "packed", Abi.encodePacked([Abi.uint8], [256])],
  ["OutOfRange", "in an operation", UserOperation.pack({ ...operation, callGasLimit: 1n << 128n })],

  ["InvalidValue", "of another kind", Abi.encode(Abi.uint256, wrong(1))],
  ["InvalidValue", "no whole number", Abi.encode(Abi.uint8, 1.5)],
  ["InvalidValue", "bytes of another length", Abi.encode(Abi.bytes4, "0x01")],
  ["InvalidValue", "an array of another length", Abi.encode(Abi.array(Abi.bool, 2), [true])],
  ["InvalidValue", "a missing field", Abi.encode(Order, wrong({ id: 1n }))],
  ["InvalidValue", "too few values", Abi.encode([Abi.bool, Abi.bool], wrong([true]))],
  ["InvalidValue", "refused by a Schema", Abi.encode(Line, { ...order, id: 0n })],
  ["InvalidValue", "no Option", Fn.encodeOutput(Fn.optional(balanceOf), wrong(1n))],
  ["InvalidValue", "no error of a contract", Err.encode(wrong(new Error("no")))],
  ["InvalidValue", "codes of an app", Call.attribution([])],

  ["InvalidData", "cut short", Abi.decode(Order, "0x01")],
  ["InvalidData", "half a byte", Abi.decode(Abi.bool, "0x1")],
  ["InvalidData", "no hex", Abi.decode(Abi.bool, wrong("0xzz"))],
  ["InvalidData", "a changed word", Abi.decode(Abi.bool, words("2"))],
  ["InvalidData", "a result", Fn.decodeOutput(balanceOf, "0x01")],
  ["InvalidData", "calldata of no function", Fn.decodeCall([transfer], "0x01")],
  ["InvalidData", "raw data", Call.encode({ to: USER, data: "0x123" })],
  ["InvalidData", "of a multicall", Effect.fromResult(Multicall3.outcomesOf(words("20", "0"), 1))],
  ["InvalidData", "a packed operation", unpacked()],
  // the bytes are those of the plain type: what is refused is still what was read
  ["InvalidData", "read, and refused by a Schema", Abi.decode(Line, noId)],
  ["InvalidData", "a result that a Schema refuses", Fn.decodeOutput(lineOf, noId)],
  ["InvalidData", "a number that a Schema refuses", Abi.decode(Small, words("65"))],
  ["InvalidData", "a symbol that is no text", FakeReader.make(() => noText).provide(symbol)],
  ["InvalidData", "nothing, to decode by itself", Abi.decode(Abi.uint256, "0x")],

  ["NoData", "no contract", silent.provide(balanceOf(USER).at(MULTICALL3))],
  ["NoData", "a result", Fn.decodeOutput(balanceOf, "0x")],

  ["InvalidDefinition", "no type", Abi.encode(wrong("uint256"), wrong(1n))],
  ["InvalidDefinition", "a tuple of nothing", Abi.encode(wrong(Abi.tuple(wrong([]))), wrong([]))],
  ["InvalidDefinition", "an item", Fn.encodeCall((Unreadable as any).odd(1))],
  ["InvalidDefinition", "packs no struct", Abi.encodePacked([Order], [order])],
  ["InvalidDefinition", "no event", Ev.encode(wrong(class {}), wrong({}))],

  ["NotFound", "a selector", Fn.decodeCall([transfer], "0xdeadbeef")],
  ["NotFound", "a field to filter", filtered({ size: 1 })],
];

function unpacked() {
  return Effect.flatMap(UserOperation.pack(operation), (packed) =>
    UserOperation.unpack({ ...packed, gasFees: "0x01" }),
  );
}

function filtered(args: object) {
  return silent.provide(Ev.logs(Sent, { args: wrong(args) }));
}

describe("the reason of an AbiError", () => {
  it.effect.each(failures)("%s: %s", ([tag, , effect]) =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(effect);
      assert.instanceOf(failure, Abi.Error);
      assert.deepStrictEqual(failure.reason, { _tag: tag });
    }),
  );

  it.effect("is what a form matches on, beside the other failures", () =>
    Effect.gen(function* () {
      const said = (text: bigint) =>
        Abi.encode(Abi.uint8, wrong(text)).pipe(
          Effect.catchReason("AbiError", "OutOfRange", () => Effect.succeed("too big")),
          Effect.catchTag("AbiError", () => Effect.succeed("not a number")),
        );
      assert.strictEqual(yield* said(wrong(256)), "too big");
      assert.strictEqual(yield* said(wrong("1")), "not a number");
    }),
  );

  it("says the same in a Result, with the words it had", () => {
    const refused = Abi.encodeResult(Abi.uint8, 256);
    assert.isTrue(Result.isFailure(refused));
    if (Result.isFailure(refused)) {
      assert.strictEqual(refused.failure.reason._tag, "OutOfRange");
      assert.strictEqual(refused.failure.message, "Cannot encode uint8: 256 does not fit in uint8");
    }
  });
});
