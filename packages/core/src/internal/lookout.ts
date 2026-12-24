/**
 * What a signer that signs here leaves for the waits of the same transport: a look for what the
 * node forgot of an account, which sends it again. A wait runs it and knows nothing of nonces or
 * signed bytes, so a program that only waits ships neither.
 */
import { Effect } from "effect";
import type * as Address from "../primitives/Address.ts";
import { Transport } from "../transport/service.ts";

/** A look for an account. `moved`: the chain took blocks back, so it is worth one now. */
type Lookout = (moved: boolean) => Effect.Effect<void, never, Transport>;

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
    return lookout === undefined ? Effect.void : Effect.asVoid(Effect.forkDetach(lookout(moved)));
  });
