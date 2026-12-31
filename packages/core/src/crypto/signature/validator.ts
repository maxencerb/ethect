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
 * A signature can also carry the delegation of its account (ERC-8010): an authorization the account
 * signed (EIP-7702), and a call of the sender again. The same rule holds. An account that has code
 * is asked as it is. For one that has none the node applies the authorization for the length of
 * the call, and it recovers by itself who signed it: one of another account gives this one no code.
 * No node takes an authorization with a call that has no `to`, so the validator's code is put at
 * an address for that call.
 *
 * The validator reads the last 32 bytes of the signature first, and reverts when there are
 * not that many. A signature that short is asked of the account itself: a Safe has an empty one
 * for what its owners signed on chain. It says no way to deploy an account, and no key made it.
 */
import { Effect, Result } from "effect";
import { execute } from "../../call/direct.ts";
import type { Request } from "../../call/Reader.ts";
import { Options } from "../../call/read.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { unknown } from "../../contract/internal/revert.ts";
import { ask as askNode } from "../../internal/ask.ts";
import { creation } from "../../internal/bytecode/ValidateSigOffchain.ts";
import * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getCode } from "../../rpc/namespaces/eth/state.ts";
import type * as Transport from "../../transport/Transport.ts";
import * as Account from "./account.ts";
import { padded, tail } from "./account.ts";
import { saysHowToDeploy, takenApart, wrapped } from "./erc6492.ts";
import { type Delegating, delegating } from "./erc8010.ts";
import { recoverable } from "./recoverable.ts";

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
  `${creation}${padded(address.slice(2))}${digest.slice(2)}${padded("60")}${tail(signature)}`;

/** The bytes the validator reads at the end of a signature before anything else. */
const SUFFIX = 32;

/** Where the validator's code is for a call that carries an authorization: nothing is there. */
const PLACE = "0x0000000000000000000000000000000000801080" as Address.Address;

/** What the validator answers, which is one byte. Anything else says nothing of the signature. */
const read = (answer: Hex.Hex) =>
  answer === "0x01" || answer === "0x00"
    ? Effect.succeed(answer === "0x01")
    : Effect.fail(
        new TransportError({
          reason: { _tag: "MalformedResponse", body: answer },
          message: `The signature validator answers one byte, 0x00 or 0x01: the node gave ${answer}`,
        }),
      );

/**
 * Whether an account with no code says the signature is its own once it has the code it signed
 * for. The validator asks it first, then makes the call and asks again.
 */
const askDelegated = (
  address: Address.Address,
  digest: Hash.Hash,
  { authorization, to, data, signature }: Delegating,
  block: Request["block"],
) => {
  // With a call and nobody to make it to, the account makes itself ready.
  const maker = to === Address.zero && data !== "0x" ? address : to;
  const code = deployment(address, digest, wrapped(maker, data, signature));
  return askNode(
    call({ to: PLACE, authorizationList: [authorization] }, block, { [PLACE]: { code } }),
  ).pipe(
    Effect.catchReason("RpcError", "ExecutionReverted", (reverted) =>
      Effect.fail(unknown(reverted.data ?? "0x")),
    ),
  );
};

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
    const parts = delegating(signature);
    if (parts !== undefined) {
      if (Result.isSuccess(recoverable(parts.signature, digest, address))) return true;
      if ((yield* askNode(getCode(address, block))) !== "0x") {
        return yield* Account.ask(address, digest, parts.signature);
      }
      return yield* read(yield* askDelegated(address, digest, parts, block));
    }
    if (saysHowToDeploy(signature) && (yield* askNode(getCode(address, block))) !== "0x") {
      const own = takenApart(signature)?.signature;
      return own !== undefined && (yield* Account.ask(address, digest, own));
    }
    const data = deployment(address, digest, signature);
    // One eth_call of its own, asked of the node: a signature needs no reader.
    return yield* read(yield* execute({ to: undefined, data, block, batch: false }));
  },
  Effect.catchTag("RevertUnknown", () => Effect.succeed(false)),
);
