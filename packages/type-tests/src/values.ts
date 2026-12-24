/** The values a program holds: what they are in code, and how they get there. */
import { Address, Amount, Hash, Hex, Quantity, Signature } from "@ethect/core";
import type { Effect } from "effect";
import { expectType, type Same } from "./assert.js";

const made = Address.make("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
expectType<Same<typeof made, Effect.Effect<Address.Address, Address.InvalidAddressError>>>();
expectType<
  Same<
    Address.InvalidAddressError["reason"]["_tag"],
    "Length" | "Characters" | "Checksum" | "Nonce"
  >
>();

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
expectType<Same<ReturnType<typeof Hash.make>, Effect.Effect<Hash.Hash, Hex.InvalidHexError>>>();
export const pasted = (text: string): Hash.Hash | undefined =>
  Hash.isHash(text) ? text : undefined;
expectType<
  Same<ReturnType<typeof Hash.keccak256Hex>, Effect.Effect<Hash.Hash, Hex.InvalidHexError>>
>();

// an amount is a bigint, and so are the units: a value is one times the other
expectType<Same<typeof Amount.ether, bigint>>();
export const tip: bigint = Amount.ether / 100n;
const amount = Amount.parse("1.5", 6);
expectType<Same<typeof amount, Effect.Effect<bigint, Amount.Error>>>();
expectType<Same<Amount.Error["_tag"], "AmountError">>();
expectType<
  Same<(typeof Amount.schema extends (decimals: number) => infer S ? S : never)["Type"], bigint>
>();
expectType<Same<ReturnType<typeof Amount.schema>["Encoded"], string>>();
// one class, one name
expectType<Same<Extract<keyof typeof Amount, `${string}Error`>, "Error">>();
// digits, a point and a sign: what `Intl.NumberFormat` takes with no cast
expectType<Same<ReturnType<typeof Amount.format>, `${number}`>>();
export const dollars = new Intl.NumberFormat("en").format(Amount.format(1_500_000n, 6));
// @ts-expect-error units are a bigint: a number loses digits
Amount.format(1.5, 6);

// the parts of a hex value are hex at once: nothing in them can fail
expectType<Same<ReturnType<typeof Hex.slice>, Hex.Hex>>();
expectType<Same<ReturnType<typeof Hex.padStart>, Hex.Hex>>();

const created = Address.fromCreate({ from: USDC, nonce: 1 });
expectType<Same<typeof created, Effect.Effect<Address.Address, Address.InvalidAddressError>>>();
// @ts-expect-error the hash of the init code is asked for by its name
Address.fromCreate2({ from: USDC, salt: "0x", bytecode: "0x" });

expectType<Same<ReturnType<typeof Signature.toCompact>, Hex.Hex>>();
expectType<
  Same<ReturnType<typeof Signature.hashMessage>, Effect.Effect<Hash.Hash, Signature.Error>>
>();
