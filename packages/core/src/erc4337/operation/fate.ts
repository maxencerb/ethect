/**
 * What became of an operation, as the chain proves it: who used its nonce, or deployed its account.
 *
 * ```text
 * eth_call getNonce(sender, key)            not used yet                       → open
 *   the operation deploys its account, and there is code there already: the
 *   entry point refuses it (AA10) for as long as there is
 *     eth_getLogs(AccountDeployed, sender)  deployed by another one            → over, and where
 *                                           nobody says by whom:
 *     eth_getCode, 10 blocks below            it was there already             → over
 *                                             it was not                       → barred
 * eth_getLogs(UserOperationEvent, sender)   used by this operation             → ran, and where
 *                                           used by another one                → over, and where
 *                                           used, and nobody says by whom      → open
 *                                           refused, or not answered           → open, and why
 * ```
 *
 * Of an operation whose hash alone is known, nothing but the last request is asked.
 *
 * An account has one address on many chains, and a nonce on each. Before an operation is said to be
 * over, the node is asked which chain it is on, unless that is known. A wallet given for no chain says it
 * with each answer: its user may move it.
 *
 * "over" is what lets a program sign its calls again, so it takes a proof that a reorganization does
 * not undo. It names the transaction that is one, for a wait to follow as deep as it is asked, or
 * it is 10 blocks deep. A node whose logs come after its state, one that refuses so many blocks at
 * once, and an account that used its nonce by hand (`incrementNonce` logs nothing) prove nothing.
 */
import { Effect, Result } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import { logsIn } from "../../events/criteria.ts";
import { ask } from "../../internal/ask.ts";
import { chainId as actualChainId } from "../../internal/chainId.ts";
import { staying } from "../../internal/onChain.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import { getLogs } from "../../rpc/namespaces/eth/filters.ts";
import { isTransient } from "../../transport/failures.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { SignerError } from "../../signer/errors.ts";
import { isUnasked } from "../../signer/refusals.ts";
import { SETTLED } from "../../tx/wait/signs.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import { DEPLOYED, nonceIn, RAN } from "./logs.ts";
import { isDeployed, nonceOf } from "./reads.ts";

/** An operation that was given to a bundler, or may have been. */
export interface Given {
  /** The chain it runs on. */
  readonly chainId: number;
  readonly entryPoint: EntryPoint;
  readonly sender: Address.Address;
  /** Left out when its hash is all that is known of it: what is looked for is whether it ran. */
  readonly nonce?: bigint | undefined;
  readonly hash: Hash.Hash;
  /**
   * Where to look for it: the last block before it was given, or the last one there was at the first
   * look. Left out, the last one there is.
   */
  readonly since?: bigint | undefined;
  /** Whether it carries the factory of its account. */
  readonly deploys: boolean;
  /**
   * How many blocks below `since` its nonce may have been used in: the event is looked for from
   * each in turn, until one has it. {@link REORGANIZED} alone when it was given after `since`.
   */
  readonly reaches?: ReadonlyArray<bigint> | undefined;
}

/** Why the node did not say which operation used the nonce. */
export interface Unread {
  /** What it was asked. */
  readonly method: string;
  readonly why: Error;
  /** It does not take the question, and would not the next time. Else it may answer in a moment. */
  readonly isRefused: boolean;
}

export type Fate =
  /** `next`: where to look for it the next time. `unread`: the node did not say, so it may have run. */
  | {
      readonly _tag: "open";
      readonly next?: Pick<Given, "since" | "reaches">;
      readonly unread?: Unread;
    }
  /**
   * Its account is there without it, and not for long: it is refused, and runs all the same if a
   * reorganization takes that away.
   */
  | { readonly _tag: "barred" }
  /**
   * `by`: the transaction of the operation that used its nonce, or that deployed its account. None
   * when nobody says it. `usedAt`: the block that used its nonce. The bundler may still hold it if
   * none did.
   */
  | { readonly _tag: "over"; readonly by?: Hash.Hash; readonly usedAt?: bigint }
  | { readonly _tag: "ran"; readonly transaction: Hash.Hash };

const open: Fate = { _tag: "open" };

/** Whether the node is on the chain of an operation. */
const onItsChain = ({
  chainId,
  hash,
}: Given): Effect.Effect<void, SignerError | Error, Transport> =>
  Effect.flatMap(actualChainId, (actual) =>
    actual === chainId
      ? Effect.void
      : Effect.fail(
          new SignerError({
            reason: { _tag: "ChainMismatch" },
            message: `The operation ${hash} is on chain ${chainId}, and the node is on chain ${actual}: it says nothing of it`,
          }),
        ),
  );

/**
 * How far its event is looked for below the block an operation was given at: a reorganization can
 * put it in a lower one. Two epochs, after which a block of Ethereum is final. On a chain that
 * reorganizes deeper the event is not found, and the operation is open: the safe side.
 */
const REORGANIZED = 64n;

/**
 * The same for an operation that was prepared nobody knows when: a person may have been asked for a
 * long time, or a page is opened again. A node that refuses one of them is asked no more.
 */
export const FURTHER: ReadonlyArray<bigint> = [REORGANIZED, 1_000n, 10_000n];

/**
 * What says nothing of the question: the node is over a limit, broken, or gives -32000, the code of
 * "query timeout exceeded" and of "header not found".
 */
const passing: ReadonlySet<string> = new Set([
  "RateLimited",
  "LimitExceeded",
  "InternalError",
  "InvalidInput",
]);

/** Whether a node refuses to look for the logs, and would the next time: it takes fewer blocks. */
const isRefused = (why: Error): boolean =>
  isUnasked(why, getLogs.method) ||
  (why._tag === "RpcError" && !isTransient(why) && !passing.has(why.reason._tag));

const unread = (method: string, why: Error): Extract<Fate, { _tag: "open" }> => ({
  _tag: "open",
  unread: { method, why, isRefused: isRefused(why) },
});

/** What a node that did not say failed at, in words. */
export const unreadBecause = ({ method, why }: Unread): string =>
  `the node did not say whether it ran: ${method} failed with "${why.message}"`;

/** The topic of an address: a word. */
const topicOf = (address: Address.Address): Hash.Hash =>
  `0x${address.slice(2).toLowerCase().padStart(64, "0")}` as Hash.Hash;

/**
 * Who used its nonce ({@link RAN}) or deployed its account ({@link DEPLOYED}), as the logs of that
 * event say it from a block on. `undefined` when they do not.
 */
const toldBy = (
  event: Hash.Hash,
  { entryPoint, sender, nonce, hash }: Given,
  from: bigint,
): Effect.Effect<Fate | undefined, Error, Transport> =>
  Effect.map(
    // a log of another account that has the same nonce would say that this operation is over
    logsIn(
      { address: entryPoint.address, topics: [event, null, topicOf(sender)] },
      { fromBlock: from > 0n ? from : 0n },
    ),
    (logs) => {
      const usesNonce = event === RAN;
      /** Whether an event says the nonce of this one: of a hash alone, and of cut data, none does. */
      const hasNonce = (data: Hex.Hex) => nonce !== undefined && nonceIn(data) === nonce;
      const told = logs.flatMap(({ blockNumber: at, data, removed, topics, transactionHash: by }) =>
        // a node may still have the logs of a block that a reorganization took away
        removed !== true &&
        at !== null &&
        by !== null &&
        (topics[1] === hash || !usesNonce || hasNonce(data))
          ? [{ by, at, isOwn: topics[1] === hash }]
          : [],
      );
      const own = told.find(({ isOwn }) => isOwn);
      if (own !== undefined) return { _tag: "ran", transaction: own.by };
      const [other] = told;
      return other && { _tag: "over", by: other.by, ...(usesNonce && { usedAt: other.at }) };
    },
  );

/** What became of one that deploys its account, when that one is there at the block `at`. */
const deployedBy: (given: Given, at: bigint) => Effect.Effect<Fate, Error, Transport> =
  Effect.fnUntraced(function* (given, at) {
    const told = yield* Effect.catch(
      toldBy(DEPLOYED, given, (given.since ?? at) - REORGANIZED),
      () => Effect.succeed(undefined),
    );
    if (told !== undefined) return told;
    // anybody can call its factory, and the entry point logs nothing of that
    const isSettled = at >= SETTLED && (yield* isDeployed(given.sender, at - SETTLED));
    return isSettled ? { _tag: "over" } : { _tag: "barred" };
  });

/**
 * What ran it, or used its nonce, as the logs say. `at`: the block its nonce was read at, when one
 * was said. A node that does not answer proves nothing: the bundler may still say it.
 *
 * A nonce that is used was used below, and logs that do not say by whom are late: the next look is
 * for the same blocks. Of a hash alone nobody knows whether it ran. It is looked for in the blocks
 * that came since, once it is in none of the others.
 */
const usedBy = Effect.fnUntraced(function* (
  given: Given,
  at?: bigint,
): Effect.fn.Return<Fate, never, Transport> {
  // read before the logs: they have every block up to that one
  const head = at === undefined ? yield* Effect.result(ask(blockNumber())) : Result.succeed(at);
  if (Result.isFailure(head)) return unread(blockNumber.method, head.failure);
  const { since = head.success, reaches = [REORGANIZED] } = given;
  const next = { since, reaches };
  for (const reach of reaches) {
    const told = yield* Effect.result(toldBy(RAN, given, since - reach));
    if (Result.isFailure(told)) return { ...unread(getLogs.method, told.failure), next };
    if (told.success !== undefined) return told.success;
    // nothing is below the first block
    if (since <= reach) break;
  }
  const isUsed = given.nonce !== undefined;
  return { _tag: "open", next: isUsed ? next : { since: head.success, reaches: [REORGANIZED] } };
});

const read: (given: Given) => Effect.Effect<Fate, AbiError | Error, Transport> = Effect.fnUntraced(
  function* (given) {
    const { entryPoint, sender, nonce, deploys } = given;
    if (nonce === undefined) return yield* usedBy(given);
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
    if (next > nonce) return yield* usedBy(given, at);
    return isThere && at !== undefined ? yield* deployedBy(given, at) : open;
  },
);

export const fateOf = (
  given: Given,
): Effect.Effect<Fate, SignerError | AbiError | Error, Transport> =>
  Effect.tap(staying(given.chainId)(read(given)), ({ _tag }) =>
    _tag === "over" ? onItsChain(given) : Effect.void,
  );
