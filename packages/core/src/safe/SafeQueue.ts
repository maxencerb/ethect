/**
 * Where the transactions of a Safe wait for its owners: a service with three functions, and two
 * layers that give it.
 *
 * | The layer | Keeps them                                                                      |
 * | --------- | ------------------------------------------------------------------------------- |
 * | `layer`   | in Safe's own service, the one Safe{Wallet} shows its owners, or one of your own |
 * | `memory`  | in this program: for a test, a Safe of one owner, signatures passed by hand      |
 *
 * Nothing a queue says is trusted: `Safe.waiting` and `Safe.status` hash each transaction again, and
 * check each signature. The functions of `Safe` are what a program calls.
 */
import type { DateTime, Layer, Redacted } from "effect";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Http from "./queue/http.ts";
import * as Memory from "./queue/memory.ts";
import type { SafeQueue } from "./queue/service.ts";
import type * as Safe from "./Safe.ts";

export { SafeQueueError, SafeQueueError as Error } from "../internal/safeError.ts";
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

/** Which service, and what it is told. */
export interface Options {
  /**
   * The key Safe gives an app, at developer.safe.global. It is sent to Safe's own hosts only, over
   * https.
   */
  readonly apiKey?: Redacted.Redacted<string>;
  /** The address of a service of your own. Default: `https://api.safe.global/queue`. */
  readonly url?: string | Redacted.Redacted<string>;
  /** Your app, shown to the owners beside each transaction. */
  readonly origin?: Origin;
}

/**
 * Safe's own service: what is proposed here is what the owners see in Safe{Wallet}. It is asked
 * nothing until a transaction is proposed or looked for.
 */
export const layer: (options?: Options) => Layer.Layer<SafeQueue, never, HttpClient.HttpClient> =
  Http.layer;

/** Kept by this program, and gone with it. */
export const memory: Layer.Layer<SafeQueue> = Memory.memory;
