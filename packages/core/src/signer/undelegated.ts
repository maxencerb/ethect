/**
 * Whether the account that sends can take the code of a contract as it does (EIP-7702). A signer is
 * asked before anything else: one that passes over the delegation of a request sends the calls
 * without it, and its receipt then says that all went well.
 *
 * ```text
 * Sender.delegates(account)   yes          the request has a `delegate`
 *                             no           TxUnsupported Signing, in the words of the signer that said
 *                                          so when it is one of this library
 *                             left out     no, for a signer of a program that never heard of it
 * ```
 *
 * The answer is yes or no alone. The words go beside it, so that they are heard through a signer
 * that asks another one.
 */
import { Context, Effect } from "effect";
import * as Address from "../primitives/Address.ts";
import { TxUnsupported } from "../tx/errors.ts";
import type { SignerError } from "./errors.ts";
import type { Sender } from "./service.ts";

/** Why the code of `delegate` is not taken, by what is `"sent"`, or `"signed"` and not sent. */
type Why = (delegate: Address.Address, verb: "sent" | "signed") => TxUnsupported;

/** Who asks, and hears why not. */
const Asking: Context.Reference<((why: Why) => void) | undefined> = Context.Reference<
  ((why: Why) => void) | undefined
>("@ethect/core/Signer/Undelegated", { defaultValue: () => undefined });

/** The answer of a signer of this library whose accounts never delegate as they send. */
export const never = (why: Why): Effect.Effect<boolean> =>
  Effect.map(Asking, (hears) => {
    hears?.(why);
    return false;
  });

/** What a signer answers. One that leaves `delegates` out says no. */
export const delegates = (
  signer: Sender["Service"],
  account: Address.Address,
): Effect.Effect<boolean, SignerError> => signer.delegates?.(account) ?? Effect.succeed(false);

/** What an account would do, and what asks it to: the zero address takes its code away. */
export const wanted = (delegate: Address.Address): readonly [what: string, by: string] =>
  delegate === Address.zero
    ? ["give up its code", "Delegation.revoke"]
    : [`take the code of ${delegate}`, "Tx.delegate"];

const unheard: Why = (delegate, verb) =>
  new TxUnsupported({
    reason: { _tag: "Signing" },
    message: `This signer does not say that its account can ${wanted(delegate)[0]} (EIP-7702), so nothing was ${verb}: it may pass over that in silence. Use a signer with a key. One of your own says so with \`delegates\``,
  });

/** Fails when the signer cannot have the account take the code of a contract. */
export const delegable = (
  signer: Sender["Service"],
  account: Address.Address,
  delegate: Address.Address,
  verb: "sent" | "signed",
): Effect.Effect<void, TxUnsupported | SignerError> =>
  Effect.suspend(() => {
    let why = unheard;
    return Effect.flatMap(delegates(signer, account), (can) =>
      can ? Effect.void : Effect.fail(why(delegate, verb)),
    ).pipe(
      Effect.provideService(Asking, (said) => {
        why = said;
      }),
    );
  });
