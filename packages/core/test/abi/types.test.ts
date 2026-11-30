import { describe, expectTypeOf, it } from "@effect/vitest";
import { type Brand, type Effect, Schema } from "effect";
import { Abi, type AbiError, type Address, type Hex } from "../../src/index.ts";

class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  collateral: Abi.uint128,
}) {
  get isEmpty() {
    return this.supplyShares === 0n && this.collateral === 0n;
  }
}

/** The TypeScript type of the values of a Solidity type. */
type Of<T extends Abi.Type<any>> = T["Type"];

// The assertions are checked by `vp check`: nothing here depends on what runs.
describe("the types of Abi", () => {
  it("an elementary type is the TypeScript type its values have", () => {
    expectTypeOf<Of<typeof Abi.address>>().toEqualTypeOf<Address.Address>();
    expectTypeOf<Of<typeof Abi.bool>>().toEqualTypeOf<boolean>();
    expectTypeOf<Of<typeof Abi.string>>().toEqualTypeOf<string>();
    expectTypeOf<Of<typeof Abi.bytes>>().toEqualTypeOf<Hex.Hex>();
    expectTypeOf<Of<typeof Abi.bytes1>>().toEqualTypeOf<Hex.Hex>();
    expectTypeOf<Of<typeof Abi.bytes32>>().toEqualTypeOf<Hex.Hex>();
  });

  it("an integer is a number up to 48 bits, and a bigint above", () => {
    expectTypeOf<Of<typeof Abi.uint8>>().toEqualTypeOf<number>();
    expectTypeOf<Of<typeof Abi.uint48>>().toEqualTypeOf<number>();
    expectTypeOf<Of<typeof Abi.int24>>().toEqualTypeOf<number>();
    expectTypeOf<Of<typeof Abi.int48>>().toEqualTypeOf<number>();
    expectTypeOf<Of<typeof Abi.uint56>>().toEqualTypeOf<bigint>();
    expectTypeOf<Of<typeof Abi.uint256>>().toEqualTypeOf<bigint>();
    expectTypeOf<Of<typeof Abi.int56>>().toEqualTypeOf<bigint>();
    expectTypeOf<Of<typeof Abi.int256>>().toEqualTypeOf<bigint>();
  });

  it("an array is a readonly array, of a fixed length or not", () => {
    expectTypeOf(Abi.array(Abi.uint256)).toEqualTypeOf<Abi.Type<ReadonlyArray<bigint>>>();
    expectTypeOf(Abi.array(Abi.address, 3)).toEqualTypeOf<
      Abi.Type<ReadonlyArray<Address.Address>>
    >();
    expectTypeOf(Abi.array(Abi.array(Abi.bool))).toEqualTypeOf<
      Abi.Type<ReadonlyArray<ReadonlyArray<boolean>>>
    >();
  });

  it("a tuple is a readonly tuple, and a struct a readonly object", () => {
    expectTypeOf(Abi.tuple([Abi.address, Abi.uint8])).toEqualTypeOf<
      Abi.Type<readonly [Address.Address, number]>
    >();
    const Market = Abi.struct({
      loanToken: Abi.address,
      lltv: Abi.uint256,
      tags: Abi.array(Abi.string),
    });
    expectTypeOf<Of<typeof Market>>().toEqualTypeOf<{
      readonly loanToken: Address.Address;
      readonly lltv: bigint;
      readonly tags: ReadonlyArray<string>;
    }>();
    // a struct in a struct, a tuple in an array
    const Book = Abi.struct({
      market: Market,
      orders: Abi.array(Abi.tuple([Abi.bool, Abi.int24])),
    });
    expectTypeOf<Of<typeof Book>["market"]["lltv"]>().toEqualTypeOf<bigint>();
    expectTypeOf<Of<typeof Book>["orders"]>().toEqualTypeOf<
      ReadonlyArray<readonly [boolean, number]>
    >();
  });

  it("a struct as a class is its fields and its methods", () => {
    const position = new Position({ supplyShares: 1n, collateral: 0n });
    expectTypeOf(position.supplyShares).toEqualTypeOf<bigint>();
    expectTypeOf(position.isEmpty).toEqualTypeOf<boolean>();
    expectTypeOf(Position).toExtend<Abi.Type<Position>>();
    expectTypeOf(Abi.array(Position)).toEqualTypeOf<Abi.Type<ReadonlyArray<Position>>>();
    // @ts-expect-error a field is missing
    void (() => new Position({ supplyShares: 1n }));
    // @ts-expect-error a field of the wrong type
    void (() => new Position({ supplyShares: 1, collateral: 0n }));
  });

  it("a field named by a number is refused", () => {
    // @ts-expect-error such a key would come before the others, whatever the order written
    void (() => Abi.struct({ amount: Abi.uint256, 0: Abi.address }));
    // @ts-expect-error and so is one written as text
    void (() => Abi.struct({ "1": Abi.address }));
    // @ts-expect-error the same for a class
    void (() => Abi.Class<Position>("Position")({ 0: Abi.address }));
  });

  it("an indexed type is the same type, marked", () => {
    const owner = Abi.indexed(Abi.address);
    expectTypeOf(owner).toEqualTypeOf<Abi.Indexed<Address.Address>>();
    expectTypeOf(owner.indexed).toEqualTypeOf<true>();
    expectTypeOf(owner).toExtend<Abi.Type<Address.Address>>();
  });

  it("encoding takes a value of the type, and decoding gives one", () => {
    expectTypeOf(Abi.encode(Abi.uint256, 1n)).toEqualTypeOf<
      Effect.Effect<Hex.Hex, AbiError.AbiError>
    >();
    expectTypeOf(Abi.decode(Abi.uint8, "0x")).toEqualTypeOf<
      Effect.Effect<number, AbiError.AbiError>
    >();
    expectTypeOf(Abi.decode(Position, "0x")).toEqualTypeOf<
      Effect.Effect<Position, AbiError.AbiError>
    >();
    // @ts-expect-error a number is not a uint256
    void (() => Abi.encode(Abi.uint256, 1));
    // @ts-expect-error a plain string is not an address until it is validated
    void (() => Abi.encode(Abi.address, "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2"));
    // @ts-expect-error a tuple has one value per component
    void (() => Abi.encode(Abi.tuple([Abi.bool, Abi.bool]), [true]));
    // @ts-expect-error hex starts with 0x: the value does not widen what the type takes
    void (() => Abi.encode(Abi.bytes, "1234"));
  });

  it("a list of types takes one value for each, and decodes to a tuple of them", () => {
    expectTypeOf(Abi.encode([Abi.uint256, Abi.string], [1n, "one"])).toEqualTypeOf<
      Effect.Effect<Hex.Hex, AbiError.AbiError>
    >();
    expectTypeOf(Abi.decode([Abi.uint256, Abi.string], "0x")).toEqualTypeOf<
      Effect.Effect<readonly [bigint, string], AbiError.AbiError>
    >();
    expectTypeOf(Abi.decode([Position, Abi.array(Abi.uint8)], "0x")).toEqualTypeOf<
      Effect.Effect<readonly [Position, ReadonlyArray<number>], AbiError.AbiError>
    >();
    // no type, no value
    expectTypeOf(Abi.encode([], [])).toEqualTypeOf<Effect.Effect<Hex.Hex, AbiError.AbiError>>();
    expectTypeOf(Abi.decode([], "0x")).toEqualTypeOf<
      Effect.Effect<readonly [], AbiError.AbiError>
    >();
    // a list only known as the program runs: as many values, of the type they share
    const types: ReadonlyArray<Abi.Type<bigint>> = [Abi.uint256, Abi.uint128];
    expectTypeOf(Abi.decode(types, "0x")).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<bigint>, AbiError.AbiError>
    >();
    // @ts-expect-error one value is missing
    void (() => Abi.encode([Abi.uint256, Abi.string], [1n]));
    // @ts-expect-error the values are in the order of the types
    void (() => Abi.encode([Abi.uint256, Abi.string], ["one", 1n]));
    // @ts-expect-error a number is not a uint256, in a list either
    void (() => Abi.encode([Abi.uint256], [1]));
    // @ts-expect-error hex starts with 0x: a value does not widen what its type takes
    void (() => Abi.encode([Abi.bytes], ["1234"]));
    // @ts-expect-error several values are a list, not more arguments
    void (() => Abi.encode([Abi.uint256, Abi.string], 1n, "one"));
  });

  it("a transformation of a type is a type, of what it transforms to", () => {
    const Amount = Abi.uint256.pipe(Schema.brand("Amount"));
    type Amount = bigint & Brand.Brand<"Amount">;
    expectTypeOf(Amount).toExtend<Abi.Type<Amount>>();
    expectTypeOf(Abi.decode(Amount, "0x")).toEqualTypeOf<
      Effect.Effect<Amount, AbiError.AbiError>
    >();
    expectTypeOf(Abi.struct({ amount: Amount })).toEqualTypeOf<
      Abi.Type<{ readonly amount: Amount }>
    >();
    // @ts-expect-error a plain bigint is not an Amount
    void (() => Abi.encode(Amount, 1n));
  });
});
