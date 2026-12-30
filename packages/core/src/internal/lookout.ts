/**
 * What a signer that signs here leaves for the waits of the same transport: a look for what the
 * node forgot of an account, and an ear for what became of its transactions. A wait knows nothing
 * of nonces or signed bytes, so a program that only waits ships neither.
 */
import { Effect } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import { Transport } from "../transport/service.ts";
import { chainId as transportChainId } from "./chainId.ts";
import { now } from "./now.ts";
import { perTransport } from "./perTransport.ts";

/** What a wait concluded of one transaction. */
export interface Over {
  readonly hash: Hash.Hash;
  /** Its nonce, when the wait knows it. */
  readonly nonce?: number | undefined;
  /**
   * It is in a block. Or it is over and may be signed again: it reverted there, or another
   * transaction is at its nonce. Or nobody knows.
   */
  readonly became: "mined" | "outrun" | "lost";
  /** What took its nonce, when that is known. */
  readonly by?: Hash.Hash | undefined;
}

/**
 * What a signer knows of a transaction that is in no block.
 *
 * - `"here"`: it has just seen the node take the bytes, or count the nonce as taken.
 * - `"elsewhere"`: a `Tx.Broadcast` of the program took it, and the node may never see it.
 * - an error: the node refused it, when the last look sent it again.
 */
export type Word = "here" | "elsewhere" | RpcError;

/** A transaction, and what is known of it already: who sent it, at which nonce. */
interface Asked {
  readonly hash: Hash.Hash;
  readonly nonce: number | undefined;
}

interface Lookout {
  readonly account: Address.Address;
  readonly chainId: number;
  /** Sends again what the node forgot of the account. */
  readonly look: Effect.Effect<void, never, Transport>;
  /** What it knows of a transaction now, in milliseconds. Nothing of one that is not its own. */
  readonly word: (asked: Asked, now: number) => Word | undefined;
  /** The hashes the node may have at a nonce, as far as it knows: of a raise, when it sent one. */
  readonly at: (nonce: number) => ReadonlyArray<Hash.Hash>;
  /** Ends when no look runs. */
  readonly quiet: Effect.Effect<void, never, Transport>;
  /** Gives the nonce of the transaction, when it is one of the account. */
  readonly over: (over: Over) => number | undefined;
}

/** The lookouts of each transport, by chain and account. Gone with the transport. */
const lookoutsOf = perTransport((): Map<string, Lookout> => new Map());

/** Leaves the lookout of an account that sent something through the transport in context. */
export const leave = (lookout: Lookout): Effect.Effect<void, never, Transport> =>
  Transport.useSync((transport) => {
    lookoutsOf(transport).set(`${lookout.chainId}:${lookout.account}`, lookout);
  });

/**
 * The lookout of `account`, or all when nobody said who sent a transaction: its hash says whose it
 * is. They are those for the chain the transport is on now: a wallet's user may move it. None when
 * the node does not say its chain: whoever asks next asks it again.
 */
const of = (
  account: Address.Address | undefined,
): Effect.Effect<ReadonlyArray<Lookout>, never, Transport> =>
  Transport.use((transport) => {
    const known = [...lookoutsOf(transport).values()];
    if (known.length === 0) return Effect.succeed(known);
    return transportChainId.pipe(
      Effect.map((chainId) =>
        known.filter(
          (one) => one.chainId === chainId && (account === undefined || account === one.account),
        ),
      ),
      Effect.orElseSucceed(() => []),
    );
  });

/** Runs the look of an account beside the caller, when a signer of this transport left one. */
export const look = (account: Address.Address): Effect.Effect<void, never, Transport> =>
  of(account).pipe(
    Effect.flatMap(([one]) => one?.look ?? Effect.void),
    Effect.forkDetach,
    Effect.asVoid,
  );

/** What the signers of this transport know of a transaction, whether or not its sender is known. */
export const word = (
  hash: Hash.Hash,
  sent: { readonly from: Address.Address; readonly nonce: number } | undefined,
): Effect.Effect<Word | undefined, never, Transport> =>
  Effect.zipWith(of(sent?.from), now, (known, now) => {
    const words = known.map((one) => one.word({ hash, nonce: sent?.nonce }, now));
    return words.find((word) => word !== undefined);
  });

/** What the node may have at a nonce of an account, as the signers of this transport know it. */
export const keptAt = (
  account: Address.Address,
  nonce: number,
): Effect.Effect<ReadonlyArray<Hash.Hash>, never, Transport> =>
  Effect.map(of(account), (known) => known.flatMap((one) => one.at(nonce)));

/** Ends when no look runs for an account: what one sent has reached the node. */
export const quiet = (
  account: Address.Address | undefined,
): Effect.Effect<void, never, Transport> =>
  Effect.flatMap(of(account), (known) =>
    Effect.forEach(known, (one) => one.quiet, { concurrency: "unbounded", discard: true }),
  );

/**
 * Tells the signers of this transport what became of a transaction. Gives its nonce when it is
 * one of theirs.
 */
export const tell = (
  over: Over,
  account: Address.Address | undefined,
): Effect.Effect<number | undefined, never, Transport> =>
  Effect.map(of(account), (known) => {
    const nonces = known.map((one) => one.over(over));
    return nonces.find((nonce) => nonce !== undefined);
  });
