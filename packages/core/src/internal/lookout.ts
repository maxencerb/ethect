/**
 * What a signer that signs here leaves for the waits of the same transport: a look for what the
 * node forgot of an account, or never got, which sends it again. A wait runs it and knows nothing
 * of nonces or signed bytes, so a program that only waits ships neither.
 */
import { Effect } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import { Transport } from "../transport/service.ts";

interface Lookout {
  /** A look for an account. `moved`: the chain took blocks back, so it is worth one now. */
  readonly look: (moved: boolean) => Effect.Effect<void, never, Transport>;
  /** Why the node refused a transaction it has not got, when the last look sent it again. */
  readonly refusal: (hash: Hash.Hash) => RpcError | undefined;
}

/** The looks of each transport, by account. Gone with the transport. */
const lookouts = new WeakMap<Transport["Service"], Map<Address.Address, Lookout>>();

/** Leaves the look of an account whose transactions went to the node in context. */
export const leave = (
  account: Address.Address,
  lookout: Lookout,
): Effect.Effect<void, never, Transport> =>
  Transport.useSync((transport) => {
    const known = lookouts.get(transport) ?? new Map<Address.Address, Lookout>();
    lookouts.set(transport, known.set(account, lookout));
  });

/** Runs the look of an account beside the caller, when a signer of this transport left one. */
export const look = (
  account: Address.Address,
  moved: boolean,
): Effect.Effect<void, never, Transport> =>
  Transport.use((transport) => {
    const lookout = lookouts.get(transport)?.get(account);
    return lookout === undefined
      ? Effect.void
      : Effect.asVoid(Effect.forkDetach(lookout.look(moved)));
  });

/** Why the node will not take a transaction of an account, when a signer of this transport knows. */
export const refusal = (
  account: Address.Address,
  hash: Hash.Hash,
): Effect.Effect<RpcError | undefined, never, Transport> =>
  Transport.useSync((transport) => lookouts.get(transport)?.get(account)?.refusal(hash));
