/**
 * What a program does with a signed transaction before its bytes leave: it saves them, so that a
 * crash between two lines leaves it able to say what may have been sent.
 *
 * ```text
 * Sender.signsHere          asked first: a signer that sends by itself, such as a wallet, does not have
 *                           it, and nothing else is asked → TxUnsupported Signing
 * the transaction signed    its nonce is taken, and nobody else has it
 * onSigned(signed, of)      ends well: the bytes leave
 *                           fails: nothing is sent, the nonce is given back, and the verb fails with
 *                           that very failure. After other calls of a list went out: TxPartial,
 *                           with that failure in its cause
 * ```
 *
 * A signer knows no failure of a program. It is given one of its own, a `SignerError`, that stands
 * for the program's while it unwinds.
 */
import { Cause, type Context, Effect } from "effect";
import type * as Address from "../primitives/Address.ts";
import { SignerError } from "../signer/errors.ts";
import type { Sender } from "../signer/service.ts";
import { TxUnsupported } from "./errors.ts";
import type { OnSigned } from "./Tx.ts";

/** What the program gave, and what a signer runs. */
type Given = NonNullable<OnSigned<unknown, any>["onSigned"]>;
type Saving = (...given: Parameters<Given>) => Effect.Effect<void, SignerError>;

/** What the program failed with, by the failure that stands for it. */
const causes = new WeakMap<SignerError, Cause.Cause<unknown>>();

/** What a signer runs in the place of what the program gave: with its services, and a failure it knows. */
export const saving = (onSigned: Given | undefined): Effect.Effect<Saving | undefined> =>
  onSigned === undefined
    ? Effect.undefined
    : Effect.map(
        Effect.context<never>(),
        (context) => (signed, of) =>
          Effect.suspend(() => onSigned(signed, of)).pipe(
            Effect.asVoid,
            Effect.provideContext(context as Context.Context<any>),
            Effect.catchCause((cause) => {
              const error = new SignerError({
                reason: { _tag: "Unknown" },
                message:
                  "`onSigned` failed, so the transaction it was given was not sent, and its nonce is free",
                cause: new Cause.UnknownError(Cause.squash(cause), "What `onSigned` failed with"),
              });
              causes.set(error, cause);
              return Effect.fail(error);
            }),
          ),
      );

/** Fails with what the program failed with, where nothing was sent. */
export const raised = <A, E, R>(sending: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.catch(sending, (error) => {
    const cause = error instanceof SignerError ? causes.get(error) : undefined;
    return Effect.failCause((cause as Cause.Cause<E> | undefined) ?? Cause.fail(error));
  });

/** Fails when the signer sends what it signs by itself, and `onSigned` would never run. */
export const checked = Effect.fnUntraced(function* (
  signer: Sender["Service"],
  onSigned: Given | undefined,
  account: Effect.Effect<Address.Address, SignerError>,
) {
  if (onSigned === undefined) return;
  if (signer.signsHere !== undefined && (yield* signer.signsHere(yield* account))) return;
  return yield* new TxUnsupported({
    reason: { _tag: "Signing" },
    message:
      "This signer sends what it signs by itself, as a wallet does: nobody sees the transaction before it leaves, and `onSigned` would never run. Nothing was sent. A signer with a key has it",
  });
});
