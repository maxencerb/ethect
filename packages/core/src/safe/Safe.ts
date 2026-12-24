/**
 * A Safe: an account that is a contract, for which several owners sign. What is true of one
 * wherever it is read from.
 */
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";

/** A Safe, as it is on its chain. */
export interface Info {
  readonly address: Address.Address;
  readonly chainId: number;
  /** `"1.4.1"`. Absent for a contract that is not one of Safe's own. */
  readonly version?: string;
  readonly owners: ReadonlyArray<Address.Address>;
  /** How many owners have to sign. */
  readonly threshold: number;
  /** The nonce of the next transaction it executes. */
  readonly nonce: number;
  /** Contracts that can act for it without the owners. */
  readonly modules: ReadonlyArray<Address.Address>;
  /** The contract that checks each transaction before and after. */
  readonly guard?: Address.Address;
  /** The contract that answers for the Safe what it does not answer itself, such as whether it signed. */
  readonly fallbackHandler?: Address.Address;
}

/** What is known of a Safe transaction in every state. */
export interface Progress {
  /** What the owners sign. It is no transaction hash: a node has never heard of it. */
  readonly safeTxHash: Hash.Hash;
  /** Its place in the queue: a Safe executes its transactions in the order of their nonces. */
  readonly nonce: number;
  /** How many owners have to sign it. */
  readonly required: number;
  /** The owners who have. */
  readonly confirmedBy: ReadonlyArray<Address.Address>;
  /** The owners who have not. */
  readonly notYet: ReadonlyArray<Address.Address>;
}

/** Where a Safe transaction stands. The last three are for good. */
export type Status =
  /** Owners still have to sign: `required - confirmedBy.length` of them. */
  | (Progress & { readonly _tag: "Confirming" })
  /** Signed by enough owners. Someone has to execute it, once those before it are. */
  | (Progress & { readonly _tag: "Confirmed" })
  /** Executed, in the transaction `hash`. */
  | (Progress & { readonly _tag: "Executed"; readonly hash: Hash.Hash })
  /** Executed, and its calls failed: nothing of them is kept, and its nonce is used. */
  | (Progress & { readonly _tag: "Failed"; readonly hash: Hash.Hash })
  /** The owners executed another transaction with its nonce: this one never will be. */
  | (Progress & { readonly _tag: "Replaced" });
