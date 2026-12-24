/** Solidity types: what each one is in code, and what encoding and decoding take and give. */
import { Abi, type AbiError, type Address, type Hex } from "@ethect/core";
import { type Brand, Data, type Effect, Result, Schema } from "effect";
import { expectType, type Same } from "./assert.js";

/** What the values of a type are in code. */
type Of<T> = T extends Abi.Type<infer V, any> ? V : never;

// --- the elementary types -----------------------------------------------------
expectType<Same<Of<typeof Abi.address>, Address.Address>>();
expectType<Same<Of<typeof Abi.bool>, boolean>>();
expectType<Same<Of<typeof Abi.string>, string>>();
expectType<Same<Of<typeof Abi.bytes>, Hex.Hex>>();
expectType<Same<Of<typeof Abi.bytes4>, Hex.Hex>>();
expectType<Same<Of<typeof Abi.bytes32>, Hex.Hex>>();

// an integer is a number up to 48 bits, and a bigint above
expectType<Same<Of<typeof Abi.uint8>, number>>();
expectType<Same<Of<typeof Abi.uint48>, number>>();
expectType<Same<Of<typeof Abi.int24>, number>>();
expectType<Same<Of<typeof Abi.uint56>, bigint>>();
expectType<Same<Of<typeof Abi.uint256>, bigint>>();
expectType<Same<Of<typeof Abi.int256>, bigint>>();

// --- arrays, tuples and structs -----------------------------------------------
const amounts = Abi.array(Abi.uint256);
expectType<Same<typeof amounts, Abi.Reference<ReadonlyArray<bigint>>>>();
const pair = Abi.array(Abi.address, 2);
expectType<Same<typeof pair, Abi.Reference<ReadonlyArray<Address.Address>>>>();

const reserves = Abi.tuple([Abi.uint112, Abi.uint112, Abi.uint32]);
expectType<Same<typeof reserves, Abi.Reference<readonly [bigint, bigint, number]>>>();

export const MarketParams = Abi.struct({
  loanToken: Abi.address,
  lltv: Abi.uint256,
  fees: Abi.array(Abi.uint24),
});
expectType<
  Same<
    typeof MarketParams,
    Abi.Reference<{
      readonly loanToken: Address.Address;
      readonly lltv: bigint;
      readonly fees: ReadonlyArray<number>;
    }>
  >
>();

// @ts-expect-error a key that reads as a number would come first, whatever the order written
export const numbered = Abi.struct({ amount: Abi.uint256, 0: Abi.address });

// --- a struct as a class ------------------------------------------------------
export class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  collateral: Abi.uint128,
}) {
  get isEmpty(): boolean {
    return this.supplyShares === 0n && this.collateral === 0n;
  }
}
const position = new Position({ supplyShares: 1n, collateral: 0n });
expectType<Same<typeof position.supplyShares, bigint>>();
expectType<Same<typeof position.isEmpty, boolean>>();
export const asType: Abi.Type<Position> = Position;
const positions = Abi.array(Position);
expectType<Same<typeof positions, Abi.Reference<ReadonlyArray<Position>>>>();

// @ts-expect-error a field is missing
export const partial = () => new Position({ supplyShares: 1n });

// --- an indexed type ----------------------------------------------------------
const owner = Abi.indexed(Abi.address);
expectType<Same<typeof owner, Abi.Indexed<Address.Address>>>();
expectType<Same<typeof owner.indexed, true>>();
export const stillAType: Abi.Type<Address.Address> = owner;

// --- encoding and decoding ----------------------------------------------------
const encoded = Abi.encode(MarketParams, {
  loanToken: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" as Address.Address,
  lltv: 860000000000000000n,
  fees: [100, 500],
});
expectType<Same<typeof encoded, Effect.Effect<Hex.Hex, AbiError.AbiError>>>();
const decoded = Abi.decode(Position, "0x");
expectType<Same<typeof decoded, Effect.Effect<Position, AbiError.AbiError>>>();
const [reserve0, , updatedAt]: Of<typeof reserves> = [0n, 0n, 0];
expectType<Same<typeof reserve0, bigint>>();
expectType<Same<typeof updatedAt, number>>();

// @ts-expect-error a number is not a uint256
export const narrow = () => Abi.encode(Abi.uint256, 1);
// @ts-expect-error a plain string is not an address until it has been validated
export const unchecked = () => Abi.encode(Abi.address, "0xa0b86991c6218b36c1d19d4a2e9eb0ce");
// @ts-expect-error hex starts with 0x
export const unprefixed = () => Abi.encode(Abi.bytes, "1234");

// --- several values: abi.encode(a, b) and abi.decode(data, (A, B)) -----------------
const several = Abi.encode([Abi.uint256, Abi.string], [1n, "one"]);
expectType<Same<typeof several, Effect.Effect<Hex.Hex, AbiError.AbiError>>>();
const read = Abi.decode([Abi.uint256, Abi.string, Position], "0x");
expectType<
  Same<typeof read, Effect.Effect<readonly [bigint, string, Position], AbiError.AbiError>>
>();
const nothing = Abi.decode([], "0x");
expectType<Same<typeof nothing, Effect.Effect<readonly [], AbiError.AbiError>>>();
export const noValue = Abi.encode([], []);

// @ts-expect-error one value is missing
export const tooFew = () => Abi.encode([Abi.uint256, Abi.string], [1n]);
// @ts-expect-error the values are in the order of the types
export const swapped = () => Abi.encode([Abi.uint256, Abi.string], ["one", 1n]);
// @ts-expect-error hex starts with 0x, in a list too
export const unprefixedInList = () => Abi.encode([Abi.bytes], ["1234"]);

// the same as a `Result`
const now = Abi.encodeResult([Abi.uint256, Abi.string], [1n, "one"]);
expectType<Same<typeof now, Result.Result<Hex.Hex, AbiError.AbiError>>>();
expectType<Same<ReturnType<typeof oneNow>, Result.Result<Hex.Hex, AbiError.AbiError>>>();
const oneNow = () => Abi.encodeResult(Abi.uint256, 1n);
// @ts-expect-error a number is not a uint256
export const narrowNow = () => Abi.encodeResult(Abi.uint256, 1);
// @ts-expect-error one value is missing
export const tooFewNow = () => Abi.encodeResult([Abi.uint256, Abi.string], [1n]);

// --- a type of one's own ------------------------------------------------------
type Usdc = bigint & Brand.Brand<"Usdc">;
const Usdc = Schema.BigInt.pipe(Schema.brand("Usdc"));
const UsdcAmount = Abi.uint256.pipe(Abi.schema, Schema.decodeTo(Usdc), Abi.fromSchema);
export const custom: Abi.Type<Usdc> = UsdcAmount;
const amount = Abi.decode(UsdcAmount, "0x");
expectType<Same<typeof amount, Effect.Effect<Usdc, AbiError.AbiError>>>();
const payment = Abi.struct({ to: Abi.address, amount: UsdcAmount });
expectType<Same<Of<typeof payment>, { readonly to: Address.Address; readonly amount: Usdc }>>();
// @ts-expect-error a plain bigint is not an amount of USDC
export const plain = () => Abi.encode(UsdcAmount, 1n);

// --- a map: plain functions, and a type that fails with an error of its own ------------------
const Price = Abi.uint256.pipe(
  Abi.map({
    decode: (units: bigint) => Number(units) / 1e6,
    encode: (usd: number) => BigInt(usd * 1e6),
  }),
);
expectType<Same<typeof Price, Abi.Type<number>>>();
const price = Abi.decode(Price, "0x");
expectType<Same<typeof price, Effect.Effect<number, AbiError.AbiError>>>();

class OverHundred extends Data.TaggedError("OverHundred")<{ readonly value: number }> {}
const Percent = Abi.uint8.pipe(
  Abi.mapOrFail({
    decode: (value: number) =>
      value > 100 ? Result.fail(new OverHundred({ value })) : Result.succeed(value / 100),
    encode: (share: number) =>
      share > 1
        ? Result.fail(new OverHundred({ value: share * 100 }))
        : Result.succeed(share * 100),
  }),
);
expectType<Same<typeof Percent, Abi.Type<number, OverHundred>>>();
const fee = Abi.encode(Percent, 0.5);
expectType<Same<typeof fee, Effect.Effect<Hex.Hex, AbiError.AbiError | OverHundred>>>();
// what is built of it fails with it
const fees = Abi.struct({ owner: Abi.address, fees: Abi.array(Percent) });
expectType<
  Same<
    typeof fees,
    Abi.Reference<
      { readonly owner: Address.Address; readonly fees: ReadonlyArray<number> },
      OverHundred
    >
  >
>();
const both = Abi.decode([Abi.uint256, Percent], "0x");
expectType<
  Same<typeof both, Effect.Effect<readonly [bigint, number], AbiError.AbiError | OverHundred>>
>();

// --- a type and its Schema ------------------------------------------------------
expectType<Same<ReturnType<typeof Abi.schema<number, never>>, Schema.Codec<number, Abi.Value>>>();
const fromSchema = Abi.fromSchema(Abi.schema(Abi.uint8).check(Schema.isLessThanOrEqualTo(100)));
expectType<Same<typeof fromSchema, Abi.Type<number>>>();

// --- packed: abi.encodePacked(a, b) ------------------------------------------------
const packed = Abi.encodePacked([Abi.uint256, Abi.string], [1n, "one"]);
expectType<Same<typeof packed, Effect.Effect<Hex.Hex, AbiError.AbiError>>>();
// @ts-expect-error a value for each type
export const packedTooFew = () => Abi.encodePacked([Abi.uint256, Abi.string], [1n]);
// @ts-expect-error in the order of the types
export const packedSwapped = () => Abi.encodePacked([Abi.uint256, Abi.string], ["one", 1n]);
