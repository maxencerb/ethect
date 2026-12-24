/** User operations made up at random, and one written by hand. */
import { Schema } from "effect";
import type { UserOperation } from "../../src/erc4337.ts";
import { type Address, Hex } from "../../src/index.ts";

const upTo = (bits: bigint) =>
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: (1n << bits) - 1n }));
/** Bytes of a few lengths, none and more than a word among them. */
const Bytes = Schema.Union([Schema.Literal("0x"), ...[1, 32, 33, 100].map((n) => Hex.sized(n))]);
const Word = Hex.sized(32);

const gas = { maxFeePerGas: upTo(128n), maxPriorityFeePerGas: upTo(128n) };

/** An operation of an account that is there, that a factory deploys, or that is delegated. */
export const Generated = Schema.Struct({
  sender: Hex.sized(20),
  nonce: upTo(256n),
  callData: Bytes,
  callGasLimit: upTo(128n),
  verificationGasLimit: upTo(128n),
  preVerificationGas: upTo(256n),
  ...gas,
  factory: Schema.Literals(["none", "deployed", "delegated"]),
  factoryAddress: Hex.sized(20),
  factoryData: Bytes,
  paymaster: Schema.NullOr(
    Schema.Struct({
      paymaster: Hex.sized(20),
      paymasterData: Bytes,
      paymasterVerificationGasLimit: upTo(128n),
      paymasterPostOpGasLimit: upTo(128n),
    }),
  ),
  signature: Bytes,
  chainId: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  auth: Schema.Struct({ r: Word, s: Word }),
});
export type Generated = typeof Generated.Type;

/** The operation what was generated stands for. `delegates`: whether its entry point knows EIP-7702. */
export const operationOf = (
  { factory, factoryAddress, factoryData, paymaster, chainId, auth, ...rest }: Generated,
  delegates: boolean,
): UserOperation.UserOperation =>
  ({
    ...rest,
    ...paymaster,
    ...(factory === "deployed" && { factory: factoryAddress, factoryData }),
    ...(factory === "delegated" &&
      delegates && {
        factory: "0x7702",
        factoryData,
        eip7702Auth: {
          chainId: BigInt(chainId),
          nonce: 7n,
          address: factoryAddress,
          yParity: 1,
          ...auth,
        },
      }),
  }) as UserOperation.UserOperation;

const address = (byte: string) => `0x${byte.repeat(20)}` as Address.Address;

/** An operation with every field that every entry point takes. */
export const operation: UserOperation.UserOperation = {
  sender: address("a1"),
  nonce: (5n << 64n) + 3n,
  factory: address("fa"),
  factoryData: "0xc0ffee",
  callData: "0xdeadbeef",
  callGasLimit: 1n,
  verificationGasLimit: 2n,
  preVerificationGas: 3n,
  maxFeePerGas: 4n,
  maxPriorityFeePerGas: 5n,
  paymaster: address("ba"),
  paymasterData: "0xabcd",
  paymasterVerificationGasLimit: 6n,
  paymasterPostOpGasLimit: 7n,
  signature: "0x1234",
};
