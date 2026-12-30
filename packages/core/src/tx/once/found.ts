/** What another run wrote under a key: what was sent, or why nobody can go on from it. */
import { Effect, Option } from "effect";
import { onChain } from "../../internal/onChain.ts";
import { Runs } from "../../internal/runs.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { SignerError, unknown } from "../../signer/errors.ts";
import { Sender } from "../../signer/service.ts";
import { TxLost, TxUnsupported } from "../errors.ts";
import type { Handle, Pending } from "../Tx.ts";
import { unreadable } from "../unreadable.ts";
import type { Asked } from "./asked.ts";
import * as Kept from "./kept.ts";

/** What was sent under a key, and the text that says it there. */
export interface Sent {
  readonly text: string;
  readonly pending: Pending;
  /** Its bytes, when they may not have left. */
  readonly raw?: Hex.Hex | undefined;
  /** The transactions its receipts were of, when it is a handle that gave some. */
  readonly mined?: ReadonlyArray<Hash.Hash> | undefined;
  /** The same, once this run sends it again. */
  readonly mine?: string;
  /** Its signer was asked for it, and did not say that it sent it. */
  readonly isAsked?: boolean;
  /** It reverted, and could still run then. */
  readonly isReverted?: boolean;
}

const unheard = (key: string) => {
  const cause = unknown(
    `The wallet was asked for "${key}" already, and no answer of it is there: its prompt may still be open, or the program stopped before it answered. Once somebody looked and it was not sent, Tx.forget frees that key`,
  );
  return new TxLost({ reason: { _tag: "Unanswered" }, receipts: [], cause });
};

const unread = (key: string, text: string) =>
  unreadable(
    text,
    unknown(
      `What is under "${key}" cannot be read here, so nothing was signed: a newer version of ethect may have written it, or another program. Run the version that wrote it. Tx.forget leaves it there`,
    ),
  );

const otherCalls = (key: string, sent: Pending) =>
  new TxUnsupported({
    reason: { _tag: "OtherCalls", sent },
    message: `Other calls were sent under the key "${key}", and these were not. One key is one payment: another payment takes another key. Calls that hold a date, such as a deadline, are other calls each time they are made: make them once, and keep them`,
  });

/** What was under a key, of these calls. `undefined`: nothing was sent, and they may be signed. */
export const read = (
  { key, contents }: Asked,
  text: string,
  id: Hash.Hash,
): Effect.Effect<Sent | undefined, TxLost | TxUnsupported> => {
  const kept = Option.getOrUndefined(Kept.fromJson(text));
  if (kept === undefined) return Effect.fail(unread(key, text));
  if (kept._tag === "Unsigned") return Effect.undefined;
  if (kept.sent === undefined) return Effect.fail(unheard(key));
  if (kept.calls !== contents) return Effect.fail(otherCalls(key, kept.sent));
  const { _tag, sent: pending } = kept;
  if (_tag === "Reverted") return Effect.succeed({ text, pending, isReverted: true });
  const more = _tag === "Sent" ? { raw: kept.raw, mined: kept.mined } : { isAsked: true };
  return Effect.succeed({ text, pending, mine: Kept.toJson({ ...kept, id }), ...more });
};

/** It was sent, and nobody answers: not a failure that says nothing was. */
export const unanswered = (pending: Pending, cause: NonNullable<TxLost["cause"]>) =>
  new TxLost({ reason: { _tag: "Unanswered" }, pending, receipts: [], cause });

/**
 * What to do of a transaction of a Safe that reverted, and that anybody could still execute then: a
 * nonce to send it again at, "never" to sign another one, or "sent" to wait for it as for any other.
 */
export const standing = Effect.fnUntraced(function* (key: string, pending: Pending) {
  let runs: Runs | undefined;
  const { _tag } = yield* onChain(pending.chainId, `What was sent for "${key}"`, "ask for it").pipe(
    Effect.andThen(Sender.use(({ status }) => status(pending as Handle))),
    Effect.provideService(Runs, (id, now) => {
      if (id === (pending as Handle).id) runs = now;
    }),
    Effect.mapError((error) =>
      error._tag === "TransportUnknownChain" ? error : unanswered(pending, error),
    ),
  );
  if (typeof runs === "number") return runs;
  if (_tag === "Dropped" && runs === "never") return runs;
  if (_tag === "Included" || _tag === "Pending" || runs === "never") return "sent";
  return yield* unanswered(
    pending,
    new SignerError({
      reason: { _tag: "UnknownBatch" },
      message: `What was sent for "${key}" reverted, and something took its nonce since. Nobody can say yet whether it was the same payment, executed by somebody else: ask again in a few blocks`,
    }),
  );
});
