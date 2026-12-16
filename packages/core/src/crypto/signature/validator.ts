/**
 * Asks a node whether an account signed, for an account that is a contract.
 *
 * It is one `eth_call` with no `to`: the creation code of the validator of
 * ERC-6492, followed by the account, the digest and the signature. The code
 * runs as a deployment that is never made, and what it returns is one byte.
 * It calls `isValidSignature` on the account (ERC-1271), after deploying it
 * for the length of the call when the signature says how (ERC-6492).
 */
import { Effect } from "effect";
import { execute } from "../../call/direct.ts";
import { Options } from "../../call/read.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { creation } from "../../internal/bytecode/ValidateSigOffchain.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import type * as Transport from "../../transport/Transport.ts";

/** A number or an address as one ABI word. */
const word = (digits: string) => digits.padStart(64, "0");

/**
 * The validator's code with the arguments of its constructor after it, as the
 * ABI encodes `(address, bytes32, bytes)`: the two words, where the bytes
 * start, how many they are, then the bytes up to a whole word.
 *
 * `digest` is 32 bytes and `signature` is whole bytes: the caller has checked.
 */
export const deployment = (
  address: Address.Address,
  digest: Hash.Hash,
  signature: Hex.Hex,
): Hex.Hex => {
  const bytes = signature.slice(2);
  const padded = bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0");
  const length = (bytes.length / 2).toString(16);
  return `${creation}${word(address.slice(2))}${digest.slice(2)}${word("60")}${word(length)}${padded}`;
};

/**
 * Whether the account says the signature is its own, at the block piped with
 * `Call.block` or the latest. Asked of the node itself: no reader is needed.
 *
 * A call that reverts is a no: the account refused, could not be deployed, or
 * has no code and the bytes are no signature of a key. Anything else the node
 * answers is a failure, since it says nothing of the signature.
 */
export const ask: (
  address: Address.Address,
  digest: Hash.Hash,
  signature: Hex.Hex,
) => Effect.Effect<boolean, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* (address, digest, signature) {
    const block = (yield* Options).block ?? "latest";
    const data = deployment(address, digest, signature);
    // One eth_call of its own, asked of the node: a signature needs no reader.
    const answer = yield* execute({ to: undefined, data, block, batch: false });
    if (answer === "0x01") return true;
    if (answer === "0x00") return false;
    return yield* Effect.fail(
      new TransportError({
        reason: { _tag: "MalformedResponse", body: answer },
        message: `The signature validator answers one byte, 0x00 or 0x01: the node gave ${answer}`,
      }),
    );
  },
  Effect.catchTag("RevertUnknown", () => Effect.succeed(false)),
);
