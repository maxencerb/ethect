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

/** What a wait concluded of one transaction. */
export interface Over {
  readonly hash: Hash.Hash;
  /** Its nonce, when the wait knows it. */
  readonly nonce?: number | undefined;
  /**
   * It is in a block, or the same calls with other fees are. Another transaction is, at its nonce.
   * Or nobody knows.
   */
  readonly became: "mined" | "outrun" | "lost";
  /** What took its nonce, when that is known. */
  readonly by?: Hash.Hash | undefined;
}

interface Lookout {
  readonly account: Address.Address;
  readonly chainId: number;
  /** Sends again what the node forgot of the account. */
  readonly look: Effect.Effect<void, never, Transport>;
  /** Why the node refused a transaction it has not got, when the last look sent it again. */
  readonly refusal: (hash: Hash.Hash) => RpcError | undefined;
  readonly over: (over: Over) => void;
}

/** The lookouts of each transport, by chain and account. Gone with the transport. */
const lookouts = new WeakMap<Transport["Service"], Map<string, Lookout>>();

/** Leaves the lookout of an account whose transactions went to the node in context. */
export const leave = (lookout: Lookout): Effect.Effect<void, never, Transport> =>
  Transport.useSync((transport) => {
    const known = lookouts.get(transport) ?? new Map<string, Lookout>();
    lookouts.set(transport, known.set(`${lookout.chainId}:${lookout.account}`, lookout));
  });

/** The lookouts for the chain the transport is on now: a wallet's user may move it. */
const here = Effect.flatMap(Transport, (transport) => {
  const known = [...(lookouts.get(transport)?.values() ?? [])];
  return known.length === 0
    ? Effect.succeed(known)
    : Effect.map(transportChainId, (chainId) => known.filter((one) => one.chainId === chainId));
});

/** Runs the look of an account beside the caller, when a signer of this transport left one. */
export const look = (account: Address.Address): Effect.Effect<void, never, Transport> =>
  here.pipe(
    Effect.flatMap((known) => known.find((one) => one.account === account)?.look ?? Effect.void),
    // the node did not say its chain: the next look asks again
    Effect.ignore,
    Effect.forkDetach,
    Effect.asVoid,
  );

/** Why the node will not take a transaction of an account, when a signer of this transport knows. */
export const refusal = (
  account: Address.Address,
  hash: Hash.Hash,
): Effect.Effect<RpcError | undefined, never, Transport> =>
  Transport.useSync((transport) => {
    for (const one of lookouts.get(transport)?.values() ?? []) {
      const error = one.account === account ? one.refusal(hash) : undefined;
      if (error !== undefined) return error;
    }
    return undefined;
  });

/**
 * Tells the signers of this transport what became of a transaction: the one of `account`, or all
 * when nobody said who sent it. Its hash says whose it was.
 */
export const tell = (
  over: Over,
  account: Address.Address | undefined,
): Effect.Effect<void, never, Transport> =>
  here.pipe(
    Effect.map((known) => {
      for (const one of known) if (account === undefined || account === one.account) one.over(over);
    }),
    Effect.ignore,
  );
