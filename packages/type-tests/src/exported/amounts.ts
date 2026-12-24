/**
 * Amounts, computed addresses, packed hashes and calldata read back, exported by an application.
 */
import { Abi, Address, Amount, Erc20, Fn, Hash, Hex, Signature } from "@ethect/core";
import { Config, Effect, Schema } from "effect";
import { user } from "./given.js";

export const TIP = Amount.ether / 100n;
export const typed = Amount.parse("1.5", 6);
export const checked = Amount.parseResult("1.5", 6);
export const Payment = Schema.Struct({ to: Address.schema, amount: Amount.schema(6) });
export const maxFee = Config.schema(Amount.schema(9), "MAX_FEE_GWEI");
export const shown = Amount.format(1_500_000n, 6, { digits: 2 });

export const created = Address.fromCreate({ from: user, nonce: 0 });
export const predicted = (salt: Hex.Hex, initCodeHash: Hash.Hash) =>
  Address.fromCreate2({ from: user, salt: Hex.padStart(salt, 32), initCodeHash });

/** A leaf of a Merkle tree. */
export const leaf = (account: Address.Address, value: bigint) =>
  Effect.flatMap(Abi.encodePacked([Abi.address, Abi.uint256], [account, value]), Hash.keccak256Hex);
export const packed = <A>(type: Abi.Type<A>, value: A) =>
  Abi.encodePacked([type, Abi.uint8], [value, 1]);

export const call = Fn.decodeCall([Erc20.transfer, Erc20.approve], "0x");
export const decodeAny = <const Functions extends ReadonlyArray<Fn.Any>>(
  functions: Functions,
  data: Hex.Hex,
) => Fn.decodeCall(functions, data);

export const digest = Signature.hashMessage("hello");
export const compact = Effect.map(Signature.fromCompact("0x"), Signature.toCompact);
