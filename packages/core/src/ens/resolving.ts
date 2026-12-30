import type { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import type { Servers } from "../internal/http.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Transport from "../transport/service.ts";
import type { Gateways } from "./avatar/uri.ts";
import type { EnsError } from "./errors.ts";

/** What the lookups of a layer are made with. */
export interface Resolving {
  /** The Universal Resolver. */
  readonly resolver: Address.Address;
  /** Reads a call on the transport of the names, at its latest block, offchain lookups followed. */
  readonly read: <A, E>(call: Call.View<A, E>) => Effect.Effect<A, E | Call.Error | EnsError>;
  /**
   * Runs a call as an account would send it, and sends nothing: alone, on the same transport, at
   * its latest block. An offchain lookup is a revert like any other: no server is asked.
   */
  readonly attempt: <A, E>(
    call: Call.Write<A, E>,
    account: Address.Address,
  ) => Effect.Effect<A, E | Call.Error>;
  /** The chain the names are read on. */
  readonly chainId: Effect.Effect<number, Transport.Error>;
  /** The servers that are not the node: the gateways of a lookup, the metadata of an NFT. */
  readonly servers: Servers;
  /** Where `ipfs://` and `ar://` avatars are loaded from. */
  readonly gateways: Gateways;
}

/**
 * The key of {@link Made}: no public module exports it, so nobody else writes one. It is the same in
 * two copies of this file, as the key of the service is.
 */
export const RESOLVING: unique symbol = Symbol.for("@ethect/core/Ens/resolving");

/** Made by `Ens.layer`, or by `TestEns.layer` in a test, and by no program: what it holds can change. */
export interface Made {
  readonly [RESOLVING]: Resolving;
}
