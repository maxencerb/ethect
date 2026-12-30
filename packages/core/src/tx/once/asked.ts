/** What `Tx.sendOnce` is asked under a key, and how that can end. */
import { Cause, Data, type Duration, type Effect } from "effect";
import type * as Hash from "../../primitives/Hash.ts";
import type { Sender } from "../../signer/service.ts";
import type * as Transport from "../../transport/service.ts";
import type { TransportUnknownChain } from "../../transport/unknownChain.ts";
import type { TxOnceError } from "../errors.ts";
import type { Failure, SendOnceOptions } from "../Tx.ts";
import type { Once } from "./service.ts";

export type Service = Once["Service"];
export type Needs = Sender | Transport.Transport;
export type Refusal = Failure<unknown> | TxOnceError | TransportUnknownChain;

/** The options, with what is left of the time limit in the place of the limit. */
export interface Asked extends Omit<SendOnceOptions, "timeout" | "onSent"> {
  readonly left: Effect.Effect<Duration.Duration | undefined>;
  /** What the calls do. */
  readonly contents: Hash.Hash;
}

/** Something else is under the key by now. What was signed here, or found there, did not leave. */
export class Overtaken extends Data.TaggedError("Overtaken")<{}> {}

/** Whether it was cut, or its time was over: that is about itself, and not about the key. */
export const gaveUp = (cause: Cause.Cause<Refusal | Overtaken>): boolean =>
  Cause.hasInterrupts(cause) ||
  cause.reasons.some(
    (reason) =>
      Cause.isFailReason(reason) &&
      (reason.error._tag === "SignerError" || reason.error._tag === "TxLost") &&
      reason.error.reason._tag === "TimedOut",
  );
