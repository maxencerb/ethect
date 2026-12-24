/**
 * Asks an account itself whether a signature is its own, with `isValidSignature(bytes32,bytes)`
 * (ERC-1271). Without the code of the validator: only an account that is deployed answers.
 */
import { Effect } from "effect";
import { execute } from "../../call/direct.ts";
import { Options } from "../../call/read.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/Transport.ts";

/** A number or an address as one ABI word. */
export const word = (digits: string) => digits.padStart(64, "0");

/** Whole bytes as the ABI encodes `bytes`: how many they are, then the bytes up to a whole word. */
export const tail = (signature: Hex.Hex) => {
  const bytes = signature.slice(2);
  const padded = bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
  return `${word((bytes.length / 2).toString(16))}${padded}`;
};

/** The selector of `isValidSignature(bytes32,bytes)` (ERC-1271). */
const SELECTOR = "0x1626ba7e";

/**
 * What an account answers for a signature that is its own: those four bytes in a whole word. An
 * address that answers what it was asked, such as the precompile at `0x…04`, starts with them too.
 */
const YES = SELECTOR.padEnd(66, "0");

/** `isValidSignature(digest, signature)`, as the ABI encodes the call. */
export const question = (digest: Hash.Hash, signature: Hex.Hex): Hex.Hex =>
  `${SELECTOR}${digest.slice(2)}${word("40")}${tail(signature)}`;

/**
 * Whether the account says the signature is its own, at the block piped with `Call.block` or the
 * latest. A call that reverts is a no.
 */
export const ask: (
  address: Address.Address,
  digest: Hash.Hash,
  signature: Hex.Hex,
) => Effect.Effect<boolean, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* (address, digest, signature) {
    const said = yield* execute({
      to: address,
      data: question(digest, signature),
      block: (yield* Options).block ?? "latest",
      batch: false,
    });
    // The first word, as a contract reads the answer. An address with no code answers nothing.
    return said.slice(0, 66) === YES;
  },
  Effect.catchTag("RevertUnknown", () => Effect.succeed(false)),
);
