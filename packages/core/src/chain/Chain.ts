/**
 * A chain as plain data: what is true of it whichever node answers. The chains of
 * `@ethect/core/chains` are made with {@link make}, and so is one of your own.
 *
 * ```text
 * a transport     reads the chain it is given for: Transport.layer(chain), Transport.chains([chain])
 * a wallet        is offered it: Connection.switchChain(chain)
 * ```
 */
import { type Duration, Pipeable } from "effect";
import type * as Address from "../primitives/Address.ts";

/** A contract every node of a chain has at the same address, from the same block on. */
export interface Deployment {
  readonly address: Address.Address;
  /** The block the contract was deployed in. Before it, there is no code at the address. */
  readonly blockCreated: bigint;
}

/** The contracts of an OP Stack chain, on the chain it settles on. */
export interface OpStackContracts {
  /** OptimismPortal: it takes the deposits, and proves and finalises the withdrawals. */
  readonly portal: Address.Address;
  /** L1StandardBridge: it holds the ERC-20 tokens that were deposited. */
  readonly l1StandardBridge: Address.Address;
}

/** What `make` is given: every field of a {@link Chain}. */
export interface Fields {
  /** The chain id (EIP-155). */
  readonly id: number;
  /** What a wallet shows. */
  readonly name: string;
  /** The currency that pays for gas. */
  readonly nativeCurrency: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: number;
  };
  /**
   * Public URLs that need no key. The first HTTP one is where a chain with no transport of
   * its own is reached, and all of them are what a wallet is offered.
   */
  readonly rpc: {
    readonly http: ReadonlyArray<string>;
    readonly webSocket?: ReadonlyArray<string>;
  };
  /** Its block explorers, the one a wallet opens first. */
  readonly explorers?: ReadonlyArray<{ readonly name: string; readonly url: string }>;
  /** How often a block comes. A watcher of blocks that polls starts at that pace. */
  readonly blockTime?: Duration.Duration;
  readonly contracts?: {
    /**
     * Where reads are merged. Left out, the chain has none, and reads place its code themselves.
     */
    readonly multicall3?: Deployment;
    /** The ENS universal resolver, on the chains that have the registry. */
    readonly ensUniversalResolver?: Deployment;
  };
  /** Whether what is on it has no value. */
  readonly testnet?: boolean;
  /**
   * Whether its id names no one chain: a node for development, as anvil, which starts again
   * from nothing under the same id, so that a contract deployed again at one address is
   * another contract. Answers read on it are kept per transport, never by chain: they never
   * reach a store, `Call.dehydrate`, `Call.recorded` or `Call.hydrate`.
   */
  readonly local?: boolean;
  /** For a chain that settles on another one: the id of that chain. */
  readonly sourceId?: number;
  /** For a chain of the OP Stack: its contracts on the chain of `sourceId`. */
  readonly opStack?: OpStackContracts;
}

/**
 * A chain, alone or with a transport: what reads a chain whichever way it is reached is given
 * one. A connector is, and puts its transport in place of any the chain had.
 */
export interface Any extends Fields, Pipeable.Pipeable {
  /** How the chain is reached, once a connector said it: see `Transport.Connected`. */
  readonly transport?: unknown;
}

/**
 * A chain alone. It is piped into a transport to say how it is reached:
 * `base.pipe(Transport.http(url))`, which is a `Transport.Connected` and no longer a `Chain`.
 */
export interface Chain extends Any {
  /**
   * A chain alone has no transport. So a list of chains tells those that were given one from
   * those that were not, and remembers what each transport needs.
   */
  readonly transport?: never;
}

/**
 * A chain of the OP Stack: it says which chain it settles on, and where its contracts are there.
 * `Deposit` and `Withdrawal` of `@ethect/core/op-stack` take one, and refuse any other chain.
 */
export interface OpStack extends Chain {
  readonly sourceId: number;
  readonly opStack: OpStackContracts;
}

/**
 * A chain from its fields. The fields are kept as they are given, and nothing is asked of any
 * node: a chain that is wrong shows when a transport is checked against it. Fields with a
 * `sourceId` and `opStack` make an {@link OpStack} chain.
 */
export const make: {
  /** A chain of the OP Stack from its fields, with the chain it settles on. No node is asked. */
  (fields: Fields & Pick<OpStack, "sourceId" | "opStack">): OpStack;
  /** A chain from its fields, kept as they are given. No node is asked. */
  (fields: Fields): Chain;
} = (fields: Fields): OpStack => Object.assign(Object.create(Pipeable.Prototype), fields);
