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
import * as Address from "../primitives/Address.ts";
import { SignerError } from "../signer/errors.ts";
import type { Sender } from "../signer/service.ts";
import { delegable } from "../signer/undelegated.ts";
import { TxUnsupported, wrongMaxima } from "./errors.ts";
import { Delegating } from "./options.ts";
import type { Maxima, OnSigned } from "./Tx.ts";

/** What the program gave, and what a signer runs. */
type Given = NonNullable<OnSigned<unknown, any>["onSigned"]>;
type Saving = (...given: Parameters<Given>) => Effect.Effect<void, SignerError>;

const no = Effect.succeed(false);

/** What the program failed with, by the failure that stands for it. */
const causes = new WeakMap<SignerError, Cause.Cause<unknown>>();

/**
 * What a signer runs in the place of what the program gave: with its services, and a failure it
 * knows.
 */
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

/**
 * Fails when the signer cannot do what is asked of it: one that sends what it signs by itself never
 * runs `onSigned`, one that does not pick its fees holds no `maxGasPrice` and no `maxFee`, and one that
 * does not delegate passes over `Tx.delegate`. That is asked with a `verb`: what is done with what is
 * signed. A maximum that is no bigint, or by the name it had before, is refused first.
 */
export const checked = Effect.fnUntraced(function* (
  signer: Sender["Service"],
  options: Maxima & { readonly onSigned?: unknown },
  account: Effect.Effect<Address.Address, SignerError>,
  verb?: "sent" | "signed",
) {
  const wrong = wrongMaxima(options);
  if (wrong !== undefined) return yield* wrong;
  const { onSigned, maxGasPrice, maxFee } = options;
  const most = maxFee === undefined ? maxGasPrice !== undefined && "`maxGasPrice`" : "`maxFee`";
  // The first account may change between two questions, or before the calls are planned.
  let from: Address.Address | undefined;
  const selected = Effect.gen(function* () {
    return (from ??= yield* account);
  });
  let lacks: readonly [what: string, says: string] | undefined;
  if (onSigned !== undefined && !(yield* signer.signsHere?.(yield* selected) ?? no)) {
    lacks = [
      "it sends what it signs by itself, and `onSigned` would never run",
      "`signsHere` that it runs it",
    ];
  } else if (most && !(yield* signer.capsFees?.(yield* selected) ?? no)) {
    lacks = [`it holds no ${most}`, "`capsFees` that it holds both maxima"];
  }
  if (lacks !== undefined) {
    const [what, says] = lacks;
    return yield* new TxUnsupported({
      reason: { _tag: "Signing" },
      message: `This signer works as a wallet does: ${what}. Nothing was sent. Use a signer with a key. One of your own says with ${says}`,
    });
  }
  const delegating = verb && (yield* Delegating);
  if (delegating) {
    // With no delegates method, only the address of the contract is needed for the refusal.
    const address = signer.delegates === undefined ? Address.zero : yield* selected;
    yield* delegable(signer, address, delegating(address, 0).address, verb);
  }
  return from;
});
