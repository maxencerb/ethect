import { Result, Schema } from "effect";
import { mnemonicToAccount } from "viem/accounts";
import * as Secp256k1 from "../../src/crypto/Secp256k1.ts";
import { type Address, Hex } from "../../src/index.ts";

/**
 * The mnemonic anvil starts with, as Foundry publishes it. Its keys are known
 * to everyone and hold nothing: they are the only keys these tests use.
 */
const mnemonic = "test test test test test test test test test test test junk";

/** Anvil's ten test accounts: the key as this library takes it, and viem's account for the same key. */
export const accounts = Array.from({ length: 10 }, (_, addressIndex) => {
  const viem = mnemonicToAccount(mnemonic, { addressIndex });
  const key = viem.getHdKey().privateKey!;
  return {
    viem,
    key,
    hex: Hex.fromBytes(key),
    address: viem.address.toLowerCase() as Address.Address,
  };
});

/** A digest, or any other 32 bytes. */
export const Digest = Hex.sized(32);

/** Bytes of any length, each of two digits: half a byte is refused. */
export const Whole = Hex.schema.check(
  Schema.makeFilter((hex) => hex.length % 2 === 0, { expected: "whole bytes" }),
);

/** A number that picks one of the ten accounts. */
export const Account = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }));

/** What a result succeeded with. Throws on a failure, which fails the test. */
export const ok = Result.getOrThrow;

/** The 64 bytes of a signature, `r ‖ s`, as a KMS gives them. */
export const compact = (signature: { readonly r: bigint; readonly s: bigint }): Hex.Hex =>
  `0x${[signature.r, signature.s].map((scalar) => scalar.toString(16).padStart(64, "0")).join("")}`;

/** The same signature with its `s` in the upper half of the order: what a node refuses. */
export const mirrored = <S extends { readonly s: bigint; readonly yParity: 0 | 1 }>(
  signature: S,
): S => ({
  ...signature,
  s: Secp256k1.order - signature.s,
  yParity: signature.yParity === 0 ? 1 : 0,
});
