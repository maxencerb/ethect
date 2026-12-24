/**
 * What became of an operation, as the chain proves it: who used its nonce.
 *
 * ```text
 * eth_call getNonce(sender, key)            not used yet                       → open
 *   the operation deploys its account, and there is code there already: the
 *   entry point refuses it (AA10) for as long as there is                      → over
 * eth_getLogs(UserOperationEvent, sender)   used by this operation             → ran, and where
 *                                           used by another one                → over
 *                                           used, and nobody says by whom      → open
 * ```
 *
 * "over" is what lets a program sign its calls again: it takes a proof. A node whose logs come
 * after its state, and an account that used its nonce by hand (`incrementNonce` logs nothing),
 * prove nothing.
 */
import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import { ask } from "../../internal/ask.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import { getLogs } from "../../rpc/namespaces/eth/filters.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import { nonceIn, RAN } from "./logs.ts";
import { isDeployed, nonceOf } from "./reads.ts";

/** An operation that was given to a bundler, or may have been. */
export interface Given {
  readonly entryPoint: EntryPoint;
  readonly sender: Address.Address;
  readonly nonce: bigint;
  readonly hash: Hash.Hash;
  /** The last block before it was given. */
  readonly since: bigint;
  /** Whether it carries the factory of its account. */
  readonly deploys: boolean;
}

export type Fate =
  | { readonly _tag: "open" }
  /** `spent`: another operation used its nonce. If not, the bundler may still hold this one. */
  | { readonly _tag: "over"; readonly spent: boolean }
  | { readonly _tag: "ran"; readonly transaction: Hash.Hash };

const open: Fate = { _tag: "open" };

/**
 * How far its event is looked for below the block an operation was given at: a reorganization can
 * put it in a lower one. Two epochs, after which a block of Ethereum is final. On a chain that
 * reorganizes deeper the event is not found, and the operation is open: the safe side.
 */
const REORGANIZED = 64n;

/** The topic of an address: a word. */
const topicOf = (address: Address.Address): Hash.Hash =>
  `0x${address.slice(2).toLowerCase().padStart(64, "0")}` as Hash.Hash;

export const fateOf: (given: Given) => Effect.Effect<Fate, AbiError | Error, Transport> =
  Effect.fnUntraced(function* ({ entryPoint, sender, nonce, hash, since, deploys }) {
    // Entry point 0.9 runs an operation that deploys an account that is there. For the others,
    // the code and the nonce are those of one block: read apart, from two machines of a node, the
    // code could be there because this very operation ran, and its nonce not used yet.
    const at = deploys && entryPoint.version !== "0.9" ? yield* ask(blockNumber()) : undefined;
    const [next, isThere] = yield* Effect.all(
      [
        nonceOf(entryPoint, sender, nonce >> 64n, at),
        at === undefined ? Effect.succeed(false) : isDeployed(sender, at),
      ],
      { concurrency: "unbounded" },
    );
    if (next <= nonce) return isThere ? { _tag: "over", spent: false } : open;
    const logs = yield* ask(
      getLogs({
        address: entryPoint.address,
        topics: [RAN, null, topicOf(sender)],
        fromBlock: since > REORGANIZED ? since - REORGANIZED : 0n,
      }),
    );
    const used = logs.find(({ data }) => nonceIn(data) === nonce);
    if (used === undefined || used.transactionHash === null) return open;
    return used.topics[1] === hash
      ? { _tag: "ran", transaction: used.transactionHash }
      : { _tag: "over", spent: true };
  });
