/** The types of `Abi`: elementary, arrays, tuples, structs, a class, a type of one's own, indexed. */
import { Abi } from "@ethect/core";
import { Schema, SchemaGetter } from "effect";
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

// a type of one's own: a brand, and a transformation
export const Usdc = Abi.uint256.pipe(Schema.brand("Usdc"));
export const Label = Abi.string.pipe(Schema.brand("Label"));
export const Seconds = Abi.uint48.pipe(
  Schema.decodeTo(Schema.BigInt, {
    decode: SchemaGetter.transform(BigInt),
    encode: SchemaGetter.transform(Number),
  }),
);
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
