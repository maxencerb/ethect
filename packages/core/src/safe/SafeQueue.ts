/**
 * Where the transactions of a Safe wait for its owners: a service with three functions, and the
 * layers that give it. The name of each says whose server it is.
 *
 * | The layer | Keeps them in                    | Who sees them                               |
 * | --------- | -------------------------------- | ------------------------------------------- |
 * | `hosted`  | the service of Safe{Wallet}      | Safe, and anybody who asks for this Safe    |
 * | `at`      | a service of your own, at a URL  | whoever runs it, and those it lets ask      |
 * | `stored`  | a store of the program           | whoever reads that store                    |
 * | `memory`  | this program, and gone with it   | nobody else                                 |
 *
 * Nothing a queue says is trusted: `Safe.waiting` and `Safe.status` hash each transaction again,
 * and check each signature. The functions of `Safe` are what a program calls.
 */
import type { DateTime, Layer, Redacted } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Http from "./queue/http.ts";
import * as Memory from "./queue/memory.ts";
import type { SafeQueue } from "./queue/service.ts";
import * as Stored from "./queue/stored.ts";
import type * as Safe from "./Safe.ts";

export { SafeQueueError as Error } from "../internal/safeError.ts";
export { SafeQueue } from "./queue/service.ts";

/** The app that asks for a transaction, as the owners are shown it. */
export interface Origin {
  readonly name: string;
  readonly url?: string;
}

/** What a queue holds of a transaction. */
export interface Entry {
  readonly safe: Address.Address;
  readonly chainId: number;
  readonly safeTxHash: Hash.Hash;
  readonly fields: Safe.Fields;
  readonly confirmations: ReadonlyArray<Safe.Confirmation>;
  readonly note?: string;
  readonly origin?: Origin;
  readonly proposedBy?: Address.Address;
  readonly proposedAt?: DateTime.Utc;
}

/**
 * What a queue did with a transaction it was given.
 *
 * - `"Added"`: it did not have it.
 * - `"Signed"`: it had it, and has now the signatures that were new.
 * - `"Unchanged"`: it had it, with each of these signatures.
 * - `"Unknown"`: an answer was lost on the way. The queue may have it or not, and may have had it
 *   before.
 */
export type Queued = "Added" | "Signed" | "Unchanged" | "Unknown";

/** What the service of Safe{Wallet} is told: {@link hosted}. */
export interface HostedOptions {
  /** The key Safe gives an app, at developer.safe.global. It is sent to that service alone. */
  readonly apiKey?: Redacted.Redacted<string>;
  /** Your app, shown to the owners beside each transaction. */
  readonly origin?: Origin;
}

/** What a service of your own is told: {@link at}. */
export interface AtOptions {
  /** What each request has: a token that your server wants. A value is in no failure and no span. */
  readonly headers?: Readonly<Record<string, string | Redacted.Redacted<string>>>;
  /** Your app, shown to the owners beside each transaction. */
  readonly origin?: Origin;
}

/**
 * The service of Safe{Wallet}. Safe sees each proposal and each signature, before anything is on
 * chain, and so does anybody who asks the service for this Safe. The owners find them in
 * Safe{Wallet}.
 *
 * It is asked with the `HttpClient` in context, and nothing until a transaction is proposed or looked
 * for.
 */
export const hosted: (
  options?: HostedOptions,
) => Layer.Layer<SafeQueue, never, HttpClient.HttpClient> = Http.hosted;

/**
 * A queue service that you run, at its URL, or a route of your server in front of Safe's. Whoever
 * runs it sees each proposal, and so does whoever it lets ask. Safe{Wallet} shows the owners only
 * what the service of Safe{Wallet} has.
 *
 * In a page, `/safe` is an address of the site. Any other URL has to be `https://…`. A user and a
 * password in it are sent as the `Authorization` header.
 */
export const at: (
  url: string | Redacted.Redacted<string>,
  options?: AtOptions,
) => Layer.Layer<SafeQueue, never, HttpClient.HttpClient> = Http.at;

/**
 * The memory of this program: nobody else sees the proposals, the other owners neither. They are
 * gone with it.
 */
export const memory: Layer.Layer<SafeQueue> = Memory.memory;

/**
 * A store of the program, Effect's `KeyValueStore`: a table of your database, a folder, the storage
 * of a page. Whoever reads that store sees the proposals, and nobody else: the owners have to use
 * the same one, and Safe{Wallet} shows nothing of it.
 *
 * It has a row for each signature, and what was executed stays in it. It lists every key of the
 * store to find those of a Safe: give it one of its own.
 */
export const stored: Layer.Layer<SafeQueue, never, KeyValueStore.KeyValueStore> = Stored.stored;
