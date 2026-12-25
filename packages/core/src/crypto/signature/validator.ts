/**
 * Asks a node whether an account signed, for an account that is a contract.
 *
 * It is one `eth_call` with no `to`: the creation code of the validator of
 * ERC-6492, followed by the account, the digest and the signature. The code
 * runs as a deployment that is never made, and what it returns is one byte.
 * It calls `isValidSignature` on the account (ERC-1271), after deploying it
 * for the length of the call when the signature says how (ERC-6492).
 *
 * How to deploy it is a call that whoever sent the signature chose, and the validator makes it on
 * an account that is there too, when the account says no. That call could make the account
 * the sender's for the length of the check. So an account that is there is asked as it is.
 *
 * The validator reads the last 32 bytes of the signature first, and reverts when there are
 * not that many. A signature that short is asked of the account itself: a Safe has an empty one
 * for what its owners signed on chain. It says no way to deploy an account, and no key made it.
 */
import { Effect } from "effect";
import { execute } from "../../call/direct.ts";
import { Options } from "../../call/read.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { ask as askNode } from "../../internal/ask.ts";
import { creation } from "../../internal/bytecode/ValidateSigOffchain.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { getCode } from "../../rpc/namespaces/eth/state.ts";
import type * as Transport from "../../transport/Transport.ts";
import * as Account from "./account.ts";
import { tail, word } from "./account.ts";
import { saysHowToDeploy, withoutDeployment } from "./erc6492.ts";

/**
 * The validator's code with the arguments of its constructor after it, as the
 * ABI encodes `(address, bytes32, bytes)`: the two words, where the bytes
 * start, then the bytes.
 *
 * `digest` is 32 bytes and `signature` is whole bytes: the caller has checked.
 */
export const deployment = (
  address: Address.Address,
  digest: Hash.Hash,
  signature: Hex.Hex,
): Hex.Hex =>
  `${creation}${word(address.slice(2))}${digest.slice(2)}${word("60")}${tail(signature)}`;

/** The bytes the validator reads at the end of a signature before anything else. */
const SUFFIX = 32;

/**
 * Whether the account says the signature is its own, at the block piped with
 * `Call.block` or the latest. Asked of the node itself: no reader is needed.
 *
 * A call that reverts is a no: the account refused, could not be deployed, or
 * has no code and the bytes are no signature of a key. So is an account that crashes, which the
 * validator sees by itself. Anything else the node answers is a failure, since it says nothing
 * of the signature.
 */
export const ask: (
  address: Address.Address,
  digest: Hash.Hash,
  signature: Hex.Hex,
) => Effect.Effect<boolean, Transport.Error, Transport.Transport> = Effect.fnUntraced(
  function* (address, digest, signature) {
    if (Hex.size(signature) < SUFFIX) return yield* Account.ask(address, digest, signature);
    const block = (yield* Options).block ?? "latest";
    if (saysHowToDeploy(signature) && (yield* askNode(getCode(address, block))) !== "0x") {
      const own = withoutDeployment(signature);
      return own !== undefined && (yield* Account.ask(address, digest, own));
    }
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
