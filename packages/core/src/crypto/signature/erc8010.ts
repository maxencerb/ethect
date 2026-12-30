/**
 * A signature that carries the delegation of its account (ERC-8010, a draft): what the account
 * signs, then the authorization that gives it code (EIP-7702) with a call that makes it ready, how
 * many bytes these are, and `8010` sixteen times.
 *
 * The texts of the draft disagree on the order of the parts. This is the one wallets write.
 */
import { Result } from "effect";
import { decodeParameters } from "../../abi/codec/parameters.ts";
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import { uint256, uint64, uint8 } from "../../abi/types/integers.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Authorization from "../../rpc/shapes/chain/Authorization.ts";

const END = "8010".repeat(16);

/** One word, in digits. */
const WORD = 64;

/**
 * The authorization is all words, so its fields stand among the others: `(…), address, bytes`. Its
 * nonce is written as a `uint256`: no account has one of more than 8 bytes, and a node refuses it.
 */
const PARTS = [uint256, address, uint64, uint8, bytes32, bytes32, address, bytes];

export interface Delegating {
  readonly authorization: Authorization.Authorization;
  /** The call that makes the account ready: whoever sent the signature chose it. */
  readonly to: Address.Address;
  readonly data: Hex.Hex;
  readonly signature: Hex.Hex;
}

/** The parts of the bytes, or nothing when they are no such signature. */
export const delegating = (signature: Hex.Hex): Delegating | undefined => {
  if (!signature.endsWith(END)) return undefined;
  const sized = signature.length - END.length;
  const length = Number(`0x${signature.slice(sized - WORD, sized)}`);
  const from = sized - WORD - length * 2;
  // NaN too: bytes that are not there have no length
  if (!(from >= 2)) return undefined;
  const parts = Result.flatMap(
    Hex.toBytesResult(`0x${signature.slice(from, sized - WORD)}`),
    (encoded) => decodeParameters(PARTS, encoded),
  );
  if (Result.isFailure(parts)) return undefined;
  const [chainId, delegate, nonce, yParity, r, s, to, data] = parts.success as [
    bigint,
    Address.Address,
    bigint,
    number,
    Hex.Hex,
    Hex.Hex,
    Address.Address,
    Hex.Hex,
  ];
  return {
    authorization: { chainId, address: delegate, nonce, yParity, r, s },
    to,
    data,
    signature: signature.slice(0, from) as Hex.Hex,
  };
};
