/**
 * The messengers, one on each chain. The bridges speak through them: a token is a message, which
 * the messenger of the other chain runs. One that fails there is kept, and anyone can have it run
 * again, with the bytes it was first run with.
 */
import { min } from "effect/BigInt";
import { bool } from "../abi/types/elementary.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { indexed } from "../abi/types/indexed.ts";
import type * as Call from "../call/Call.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import * as Bytes from "../crypto/bytes.ts";
import type { _ } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { TRANSACTION } from "../signer/local/gasMargin.ts";

/** The call that runs a failed message again, and what it has to be sent with. */
export interface Retry {
  readonly call: Call.Call;
  /**
   * The `fields` of the send. They hold the gas, which has to be said: with too little, the
   * messenger succeeds and the message fails again, so that a node or a wallet estimates too low.
   */
  readonly fields: { readonly gas: bigint };
}

/** Whether a message was run and succeeded, by its hash. */
export const successfulMessages = Fn.view<[messageHash: _]>()("successfulMessages", {
  inputs: [bytes32],
  outputs: bool,
});

/** Whether a message was run and failed, once at least: it stays true after a retry that worked. */
export const failedMessages = Fn.view<[messageHash: _]>()("failedMessages", {
  inputs: [bytes32],
  outputs: bool,
});

/** A message failed, and is kept. The transaction it is in succeeds. */
export const FailedRelayedMessage = Ev.make("FailedRelayedMessage", { msgHash: indexed(bytes32) });

/** How a call of `relayMessage(uint256,address,address,uint256,uint256,bytes)` starts. */
const RELAY = "0xd764ad0b";

/**
 * Whether `data` runs the message that a messenger knows by `messageHash`, which is the hash of that
 * very call. A person signs it, and a node said it: any other call would be one that the node chose.
 */
export const runs = (data: Hex.Hex, messageHash: Hash.Hash): boolean => {
  const bytes = data.startsWith(RELAY) ? Bytes.whole(data) : undefined;
  return bytes !== undefined && Hash.keccak256(bytes) === messageHash;
};

/**
 * Runs a message again, with twice the gas it had the first time, or the most a transaction may
 * have: on the L2 too, where a deposit alone may have more. Its ether is there already.
 */
export const again = (to: Address.Address, data: Hex.Hex, gas: bigint): Retry => ({
  call: { to, data },
  fields: { gas: min(2n * gas, TRANSACTION) },
});
