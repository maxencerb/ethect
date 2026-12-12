/** The types of `Abi`: elementary, arrays, tuples, structs, a class, a type of one's own, indexed. */
import { Abi } from "@ethect/core";
import { Data, Result, Schema } from "effect";
import { data, user } from "./given.js";

export const address = Abi.address;
export const bool = Abi.bool;
export const text = Abi.string;
export const bytes = Abi.bytes;
export const word = Abi.bytes32;
export const small = Abi.uint8;
export const amount = Abi.uint256;
export const tick = Abi.int24;

export const amounts = Abi.array(Abi.uint256);
export const pair = Abi.array(Abi.address, 2);
export const reserves = Abi.tuple([Abi.uint112, Abi.uint112, Abi.uint32]);
export const MarketParams = Abi.struct({
  loanToken: Abi.address,
  oracle: Abi.address,
  lltv: Abi.uint256,
});
export const Book = Abi.struct({
  market: MarketParams,
  orders: Abi.array(Abi.tuple([Abi.bool, Abi.int24])),
});

export class Position extends Abi.Class<Position>("Position")({
  supplyShares: Abi.uint256,
  collateral: Abi.uint128,
}) {
  get isEmpty(): boolean {
    return this.supplyShares === 0n && this.collateral === 0n;
  }
}
export const positions = Abi.array(Position);

// a type of one's own: a brand through its Schema, a map, and one that fails
export const Usdc = Abi.uint256.pipe(Abi.schema, Schema.brand("Usdc"), Abi.fromSchema);
export const Label = Abi.string.pipe(Abi.schema, Schema.brand("Label"), Abi.fromSchema);
export const Seconds = Abi.uint48.pipe(Abi.map({ decode: BigInt, encode: Number }));
export class OverHundred extends Data.TaggedError("OverHundred")<{ readonly value: number }> {}
export const Percent = Abi.uint8.pipe(
  Abi.mapOrFail({
    decode: (value: number) =>
      value > 100 ? Result.fail(new OverHundred({ value })) : Result.succeed(value / 100),
    encode: (share: number) =>
      share > 1 ? Result.fail(new OverHundred({ value: share })) : Result.succeed(share * 100),
  }),
);
export const Fees = Abi.struct({ owner: Abi.address, fees: Abi.array(Percent) });
export const SchemaOfPercent = Abi.schema(Percent);
// functions of one's own that build types
export const nonZero = <E>(type: Abi.Type<bigint, E>) =>
  type.pipe(
    Abi.mapOrFail({
      decode: (value: bigint) =>
        value === 0n ? Result.fail(new OverHundred({ value: 0 })) : Result.succeed(value),
      encode: (value: bigint) => Result.succeed(value),
    }),
  );
export const boxed = <T, E>(type: Abi.Type<T, E>) =>
  type.pipe(
    Abi.map({
      decode: (value: T) => ({ value }),
      encode: (box: { readonly value: T }) => box.value,
    }),
  );
export const listOf = <T, E>(type: Abi.Type<T, E>) => Abi.struct({ items: Abi.array(type) });
export const Payment = Abi.struct({ to: Abi.address, amount: Usdc });

// indexed: a value, a reference type, a type of one's own
export const indexedOwner = Abi.indexed(Abi.address);
export const indexedName = Abi.indexed(Abi.string);
export const indexedIds = Abi.indexed(Abi.array(Abi.uint256));
export const indexedLabel = Abi.indexed(Label, "hash");
export const indexedUsdc = Abi.indexed(Usdc);

// encoding and decoding: what they fail with is an error of a module this file does not import
export const encoded = Abi.encode(MarketParams, { loanToken: user, oracle: user, lltv: 1n });
export const decoded = Abi.decode(Position, data);
export const several = Abi.decode([Abi.uint256, Abi.string, Position], data);
