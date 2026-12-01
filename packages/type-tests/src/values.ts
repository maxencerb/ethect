/** The values a program holds: what they are in code, and how they get there. */
import { Address, Hash, Hex, Quantity } from "@ethect/core";
import type { Effect } from "effect";
import { expectType, type Same } from "./assert.js";

const made = Address.make("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
expectType<Same<typeof made, Effect.Effect<Address.Address, Address.InvalidAddressError>>>();

// A constant at the top of a file: an address at once, with no effect to run.
export const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
expectType<Same<typeof USDC, Address.Address>>();
expectType<Same<typeof Address.makeUnsafe, (value: string) => Address.Address>>();
// @ts-expect-error only text is an address
Address.makeUnsafe(0xa0b8);

// @ts-expect-error a string is not an address until it has been validated
export const unchecked: Address.Address = "0x0000000000000000000000000000000000000000";

// an address is hex, and a hash is too
export const asHex: Hex.Hex = Address.zero;
expectType<Same<Hash.Hash, Hex.Hex>>();
expectType<Same<ReturnType<typeof Address.checksum>, Address.ChecksumAddress>>();

// what the schemas read, and from what
expectType<Same<typeof Address.schema.Type, Address.Address>>();
expectType<Same<typeof Address.wireSchema.Type, Address.Address>>();
expectType<Same<typeof Address.wireSchema.Encoded, string>>();
expectType<Same<typeof Hash.schema.Type, Hex.Hex>>();
expectType<Same<typeof Hex.schema.Type, Hex.Hex>>();
expectType<Same<typeof Quantity.schema.Type, bigint>>();
expectType<Same<typeof Quantity.numberSchema.Type, number>>();
expectType<Same<typeof Quantity.schema.Encoded, string>>();

const bytes = Hex.toBytes("0x1234");
expectType<Same<typeof bytes, Effect.Effect<Uint8Array, Hex.InvalidHexError>>>();
expectType<Same<ReturnType<typeof Hash.keccak256Utf8>, Hex.Hex>>();
