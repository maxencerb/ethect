/**
 * A transaction that a strategy of the program sends: one with a count of its own, such as a row of a
 * database. It fails in ways of its own, before the transaction leaves or after. Whatever it does,
 * one transaction leaves at most, and one that left is never told as not sent.
 *
 * ```text
 * the strategy                                      the signer says
 *   fails, and nothing left                         a SignerError, with what it said as the cause
 *                                                   what `send` or the node failed with, as it is
 *   fails, or is stopped, once `send` ended well    what `send` gave, and a warning
 *   stops `send` when the bytes have left           their pending, in doubt, and a warning
 *   runs `send` again once it ended well            what it gave the first time: nothing is sent
 *   runs it again when it stopped the first         that run fails: the first may be mined
 *   runs it again when it was refused               it is sent, at the nonce it is given now
 *   ends, and did not run `send`                    a SignerError: nothing was sent
 *   runs `send` once it is over itself              that run fails, and nothing leaves
 * ```
 */
import { Cause, Effect, Exit } from "effect";
import { RpcError } from "../../errors/RpcError.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { turns } from "../../internal/alive.ts";
import { type Left, type Listener, muted } from "../../internal/limit.ts";
import type * as Tx from "../../tx/Tx.ts";
import { SignerError } from "../errors.ts";

type Send<A, E, R> = (nonce: number) => Effect.Effect<A, E, R>;

const failed = (message: string, cause?: Cause.Cause<unknown>) =>
  new SignerError({
    reason: { _tag: "Unknown" },
    message,
    ...(cause !== undefined && {
      cause: new Cause.UnknownError(Cause.squash(cause), "What the strategy of `nonces` said"),
    }),
  });

/**
 * What a send fails with by itself: it says what happened, and a strategy that gives it on adds
 * nothing.
 */
const isSaid = (error: unknown): error is RpcError | TransportError | SignerError =>
  error instanceof RpcError || error instanceof TransportError || error instanceof SignerError;

/**
 * Runs `use`, the strategy, with a `send` that lets one transaction leave. `limit` hears of it before
 * it does. `inDoubt` makes what `send` would have given, for one that left and was stopped.
 */
export const guarded = <A, E, R, R2>(
  use: (send: Send<A, E | SignerError, R>) => Effect.Effect<A, unknown, R2>,
  send: (nonce: number, limit: Listener) => Effect.Effect<A, E, R>,
  limit: Listener | undefined,
  inDoubt: (left: Tx.Transactions, doubt: SignerError) => A,
): Effect.Effect<A, E | RpcError | TransportError | SignerError, R2> =>
  Effect.suspend(() => {
    const turn = turns(1);
    let sent: { readonly value: A } | undefined;
    let left: Tx.Transactions | undefined;
    let refused: { readonly error: E } | undefined;
    let isOver = false;
    const heard = limit ?? muted({ isOver: () => false });
    const listener: Listener = {
      ...heard,
      leaves: (leaving: Left) => {
        // the strategy is over, and the program was told what became of the send
        if (isOver || !heard.leaves(leaving)) return false;
        if (typeof leaving !== "string" && leaving._tag === "Transactions") left = leaving;
        return true;
      },
    };
    const once: Send<A, E | SignerError, R> = (nonce) =>
      turn(
        Effect.suspend((): Effect.Effect<A, E | SignerError, R> => {
          if (sent !== undefined) return Effect.succeed(sent.value);
          if (isOver || left !== undefined) {
            return Effect.fail(
              failed(
                isOver
                  ? "The strategy of `nonces` is over, and ran `send` after that: nothing is sent"
                  : "The strategy of `nonces` stopped a transaction that had left, and it may be mined: nothing else is sent in its place",
              ),
            );
          }
          return send(nonce, listener).pipe(
            Effect.map((value) => {
              sent = { value };
              return value;
            }),
            // a failure says that nothing was sent: the next run may send
            Effect.tapError((error) =>
              Effect.sync(() => {
                left = undefined;
                refused = { error };
              }),
            ),
          );
        }),
      );
    return use(once).pipe(
      // when it is interrupted too: what it left behind sends nothing later
      Effect.onExit(() =>
        Effect.sync(() => {
          isOver = true;
        }),
      ),
      Effect.exit,
      Effect.flatMap((exit): Effect.Effect<A, E | RpcError | TransportError | SignerError> => {
        const cause = Exit.isFailure(exit) ? exit.cause : undefined;
        const name =
          left === undefined ? "" : ` ${left.hashes.at(-1)} (nonce ${left.nonces?.at(-1)})`;
        if (sent !== undefined) {
          const { value } = sent;
          return cause === undefined
            ? Effect.succeed(value)
            : Effect.as(
                Effect.logWarning(
                  `The strategy of \`nonces\` failed after its transaction${name} was sent. The transaction stands, and the strategy may give its nonce again`,
                  cause,
                ),
                value,
              );
        }
        if (left !== undefined) {
          const doubt = failed(
            `The strategy of \`nonces\` stopped the transaction${name} once it had left: it may be mined`,
            cause,
          );
          return Effect.as(Effect.logWarning(doubt.message, doubt), inDoubt(left, doubt));
        }
        if (cause === undefined) {
          return Effect.fail(
            refused?.error ??
              failed("The strategy of `nonces` ended and never ran `send`: nothing was sent"),
          );
        }
        const error = Cause.squash(cause);
        return Effect.fail(
          isSaid(error) || error === refused?.error
            ? (error as E)
            : failed("The strategy of `nonces` failed, and nothing was sent", cause),
        );
      }),
    );
  });
