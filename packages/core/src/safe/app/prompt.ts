/**
 * What Safe{Wallet} shows its user, one at a time.
 *
 * ```text
 * before a prompt        rpcCall eth_getCode(the Safe), until there is code. With none it is refused:
 *                        a Safe that is not deployed signs nothing, and Safe{Wallet} would deploy it
 *                        and never answer
 *                        getSafeInfo, last. Of another Safe than the one the page was opened in:
 *                        refused, or the calls would be proposed to the owners of that one
 * a prompt               waits for as long as the owner takes
 *   "Transaction was rejected"   4001. Also when the owner signed a message, and closed the window
 *                                before the others did
 *   another one is open          -32002, and nothing is posted: see `prompt`
 * ```
 */
import { Deferred, Effect } from "effect";
import { now } from "../../internal/now.ts";
import { codes } from "../../internal/rpcCodes.ts";
import type { SafeAppError } from "../../internal/safeAppError.ts";
import { getCode } from "../../rpc/namespaces/eth/state.ts";
import { notSent } from "../../signer/refusals.ts";
import { Transport } from "../../transport/service.ts";
import { type Identity, identity } from "./answers.ts";
import { isRejected, type Refusal, refusalOf } from "./refusal.ts";
import type { SafeApp } from "./service.ts";

/** How long a prompt with no answer keeps the next one from being shown, in milliseconds. */
const HELD = 60_000;

/** What a prompt is refused with once Safe{Wallet} shows a later one: it answers the last alone. */
const forgotten: Refusal = {
  code: codes.InternalError,
  message:
    "Safe{Wallet} was asked for something else before it answered this, and does not say whether it was signed: look there before you ask again",
};

/**
 * Said of a prompt after one with no answer: Safe{Wallet} says "rejected" for it when that one is
 * closed.
 */
const unsure: Refusal = {
  code: codes.InternalError,
  message:
    "Safe{Wallet} closed one of two requests, and does not say which: this one may have been signed. Look there before you ask again",
};

/** Has Safe{Wallet} show a prompt, and gives what its user answered. */
export type Prompt = <A>(
  question: Effect.Effect<A, SafeAppError, SafeApp>,
) => Effect.Effect<A, Refusal, SafeApp>;

/** The prompts of a page: `page` is the node of the Safe. */
export const prompting = (safe: Identity, page: Transport["Service"]): Prompt => {
  /**
   * The user may go to another Safe with this page open: Safe{Wallet} loads the page again, but not
   * when it still has that Safe from a moment ago. A prompt does not say which Safe it is for, so
   * nothing is waited for between this and the prompt.
   */
  const here = identity.pipe(
    Effect.mapError((error): Refusal => ({ ...refusalOf(error), data: notSent })),
    Effect.flatMap(({ address, chainId }) =>
      address === safe.address && chainId === safe.chainId
        ? Effect.void
        : Effect.fail<Refusal>({
            code: codes.Unauthorized,
            message: `Safe{Wallet} now shows the Safe ${address} on chain ${chainId}, and this page is of ${safe.address} on chain ${safe.chainId}. Load the page again`,
            data: notSent,
          }),
    ),
  );

  let deployed = false;
  /**
   * A Safe with no code can sign nothing. When its node cannot say, the owner sees for themself. The
   * code is of the chain of `here`, which is asked after it.
   */
  const ready = Effect.gen(function* () {
    if (deployed) return yield* here;
    const code = yield* getCode(safe.address, "latest").pipe(
      Effect.provideService(Transport, page),
      Effect.orElseSucceed(() => undefined),
    );
    yield* here;
    if (code === "0x") {
      return yield* Effect.fail<Refusal>({
        code: codes.TransactionRejected,
        message:
          "This Safe is not activated yet, and can sign nothing: activate it in Safe{Wallet} first",
        data: notSent,
      });
    }
    deployed = code !== undefined;
  });

  /** The prompt with no answer yet. */
  let open:
    | { readonly since: number; readonly later: Deferred.Deferred<never, Refusal> }
    | undefined;

  /**
   * Has Safe{Wallet} show a prompt, unless it shows one: it has a single window, and answers for
   * the last request alone. Of two, it would say "rejected" for one its owner signed, or nothing
   * for either, and an app that hears "rejected" has its user pay again.
   *
   * Two windows close with no answer: the one of a message signed on chain, and any whose owner
   * chose "Add to batch". So one with no answer after a minute holds nothing back any more. A
   * later prompt ends it, and is not said refused when what Safe{Wallet} closed may be the other
   * one.
   */
  const prompt = Effect.fnUntraced(function* <A>(
    question: Effect.Effect<A, SafeAppError, SafeApp>,
  ): Effect.fn.Return<A, Refusal, SafeApp> {
    // From when it is asked for, as whoever asks counts it.
    const since = yield* now;
    yield* ready;
    const before = open;
    if (before !== undefined && since - before.since < HELD) {
      return yield* Effect.fail<Refusal>({
        code: codes.ResourceUnavailable,
        message:
          "Safe{Wallet} is already asking for a signature: finish or close it first. If nothing is open there, try again in a minute",
        data: notSent,
      });
    }
    const own = { since, later: Deferred.makeUnsafe<never, Refusal>() };
    open = own;
    if (before !== undefined) yield* Deferred.fail(before.later, forgotten);
    return yield* question.pipe(
      Effect.mapError((error) =>
        before !== undefined && isRejected(error) ? unsure : refusalOf(error),
      ),
      Effect.raceFirst(Deferred.await(own.later)),
      Effect.ensuring(
        Effect.sync(() => {
          if (open === own) open = undefined;
        }),
      ),
    );
  });

  return prompt;
};
