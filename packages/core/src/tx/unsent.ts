/**
 * Whether a failure of a send says that nothing was sent.
 *
 * ```text
 * a failure                              nothing was sent
 *   SignerRejected                       yes: the person said no
 *   SignerError                          yes, but for AlreadyKnown and UnknownBatch: somebody has it
 *   TxReverted with no receipt           yes: it was found before anything was signed
 *              with receipts             no: one is in a block, or others went out before it
 *   TxNoContract, AbiError               yes: it was found before the signer was asked
 *   TxUnsupported                        yes, but for OtherCalls and Replacement: those speak of what
 *                                        was sent
 *   RpcError, TransportError             yes: once something left, a send says TxLost in their place
 *   TxLost, TxPartial, TxDropped         no
 *   TxOnceError, TransportUnknownChain   no: something may be under the key
 *   any other, of a program              no: nobody here knows it
 *
 * any of them, of a question about something that was sent (a wait, a receipt, where a Safe, a deposit
 * or a withdrawal stands), of what takes the place of another one or gives it again, or of a
 * `Tx.sendOnce` before it knew what is under its key
 *                                  no: they look the same, and are marked as they come
 * ```
 */
import { Effect, Predicate } from "effect";

/** Failures of what follows a send, or beside which somebody else may send. */
const beside = /* @__PURE__ */ new WeakSet<object>();

/** Says of a failure that it tells nothing of whether something was sent: {@link isUnsent} is false for it. */
export const saysLittle = (error: unknown): Effect.Effect<void> =>
  Effect.sync(() => {
    if (Predicate.isObjectOrArray(error)) beside.add(error);
  });

/** The same of each failure of an effect. */
export const besideSend = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.tapError(effect, saysLittle);

/**
 * Tells whether a failure of `Tx.send`, `Tx.submit` or `Tx.sendOnce` says that nothing was sent, and
 * that nobody holds anything of it: the same calls can be sent again.
 *
 * ```ts
 * Tx.send(call).pipe(
 *   Effect.retry({ while: (error) => Tx.isUnsent(error) && Transport.isTransient(error), times: 3 }),
 * );
 * ```
 *
 * It is `false` when something went out, and when nobody can say. A revert that was found before
 * anything was signed is `true`, and one in a block is `false`.
 *
 * It is `false` too for what follows a send, also when the failure looks the same:
 *
 * - `Tx.wait`, `Tx.receipt`, `Tx.preconfirmed`, `Tx.speedUp` and `Tx.cancel`
 * - `Safe.status`, `Safe.changes` and `Safe.get`
 * - `UserOperation.send`, which takes what a send gave before
 * - `Deposit.wait` and `Deposit.retry`, and `of`, `status`, `changes` and `prove` of `Withdrawal`
 *
 * Around `Tx.sendOnce` nobody has to ask: the same key never pays twice. There it is `false` too while
 * another program may be signing under the key, or sends what this one signed.
 *
 * Put it on the send alone. A read that fails after the send, in the same program, fails with the
 * `Transport.Error` of a send that never left. So does a request of your own for what was sent, as
 * `Eth.getTransactionReceipt`.
 */
export const isUnsent = (error: unknown): boolean => {
  if (!Predicate.isObjectOrArray(error) || beside.has(error)) return false;
  const { _tag, reason, receipts } = error as {
    readonly _tag?: string;
    readonly reason?: { readonly _tag: string };
    readonly receipts?: ReadonlyArray<unknown>;
  };
  switch (_tag) {
    case "SignerRejected":
    case "TxNoContract":
    case "AbiError":
    case "RpcError":
    case "TransportError":
      return true;
    case "SignerError":
      return reason?._tag !== "AlreadyKnown" && reason?._tag !== "UnknownBatch";
    case "TxUnsupported":
      return reason?._tag !== "OtherCalls" && reason?._tag !== "Replacement";
    case "TxReverted":
      return receipts?.length === 0;
    default:
      return false;
  }
};
