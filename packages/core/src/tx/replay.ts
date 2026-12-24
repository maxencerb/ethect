/**
 * Why a call reverted, when all that is known is that it did: it is run on the state before its
 * block and on the state after, and believed when it reverts alike on both.
 *
 * ```text
 * before its block   after it
 *   reverts            with the same data   the reason
 *   reverts            with other data      TxUnexplained, likely: what it reverts with after
 *   reverts            passes               TxUnexplained, likely: what it reverts with before
 *   passes             reverts              TxUnexplained, likely: what it reverts with after
 *   passes             passes               TxUnexplained, nothing likely
 *   one could not be run                    TxUnexplained "unanswered", likely: what the other says
 * ```
 *
 * One run alone states wrong reasons as facts: a transaction that comes before it in the block may
 * change which error it gives. And the receipt has a word: a run that it disproves ({@link fits})
 * is likely at most, and only when the other one says nothing better.
 */
import { Effect, Result } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import { ask } from "../internal/ask.ts";
import type * as Hex from "../primitives/Hex.ts";
import { call } from "../rpc/namespaces/eth/execution.ts";
import type { Error, Transport } from "../transport/service.ts";
import type { Known } from "./declared.ts";

/** How long a run may take: with what is read before it, ten seconds in all. */
const PATIENCE = "6 seconds";

/** What one run did. */
export interface Ran {
  /** What it reverted with. `"0x"` when it failed another way, and nothing when it passed. */
  readonly data?: Hex.Hex;
  /** It failed and did not revert: out of gas, an invalid opcode. */
  readonly halted?: true;
  /** What the node said, when that is more than its data. */
  readonly cause?: RpcError;
}

/** The words of a sender that cannot pay, for its gas or its value: nothing was run. */
export const cannotPay = ({ message }: Error): boolean =>
  /insufficient funds|OutOfFunds/i.test(message);

/**
 * The words of a run that failed and did not revert: out of gas, an invalid opcode. reth and anvil
 * say "EVM error" before most of them, and Geth's words are those of the other clients.
 */
const halts = (error: RpcError): boolean =>
  !cannotPay(error) &&
  /^EVM error|out of gas|invalid (opcode|jump)|stack (underflow|limit)|return data out of bounds|code size/i.test(
    error.message,
  );

/** The words of a node that no longer has the state of a block. */
const forgotten = ({ message }: Error): boolean =>
  /missing trie node|\bstate\b.*\b(available|found|pruned)|archive/i.test(message);

/** What a revert says: its data, or the words of a node that gives none. */
const revertOf = (error: RpcError, data: Hex.Hex | undefined): Ran =>
  data !== undefined || /^execution reverted\W*$/i.test(error.message)
    ? { data: data ?? "0x" }
    : { data: "0x", cause: error };

/** Runs a call. It fails when the node could not run it. */
export const runs = (...params: Parameters<typeof call>): Effect.Effect<Ran, Error, Transport> =>
  ask(call(...params)).pipe(
    Effect.as<Ran>({}),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }, error) =>
      Effect.succeed(revertOf(error, data)),
    ),
    Effect.catchTag("RpcError", (cause) =>
      halts(cause) ? Effect.succeed<Ran>({ data: "0x", halted: true, cause }) : Effect.fail(cause),
    ),
  );

/** What a transaction was given and what it used, as {@link fits} compares them. */
export interface Gas {
  /** Nothing when the node does not say it. */
  readonly gas?: bigint | null | undefined;
  readonly gasUsed: bigint;
  /** The chain charges for the limit, whatever is used: its receipts say nothing. */
  readonly chargesLimit: boolean;
  /** It has authorizations (EIP-7702): some gas comes back even when it halts. */
  readonly authorizes: boolean;
}

/**
 * Whether a run can be what its receipt says. What halts uses all its gas, what reverts leaves
 * some.
 */
export const fits =
  ({ gas, gasUsed, chargesLimit, authorizes }: Gas) =>
  ({ data, halted }: Ran): boolean => {
    if (data === undefined || gas == null || chargesLimit) return true;
    return halted ? authorizes || gasUsed >= gas : gasUsed < gas;
  };

/** What is known when the node could not run it both times: `ran` is the one time it did. */
export const unanswered = (cause?: Error, { data, cause: said }: Ran = {}): Known => ({
  ...(data !== undefined && { data }),
  ...((cause ?? said) && { cause: cause ?? said! }),
  unsure: { replay: "unanswered", ...(cause && forgotten(cause) && { hint: "state" }) },
});

/** Whether two runs reverted with the same: the same data, or the same words when there is none. */
const alike = (one: Ran, other: Ran): boolean =>
  one.data === other.data && one.cause?.message === other.cause?.message;

/** What the run before its block and the run after it say together, and the receipt with them. */
export const twice = <R>(
  before: Effect.Effect<Ran, Error, R>,
  after: Effect.Effect<Ran, Error, R>,
  fitting: (ran: Ran) => boolean,
): Effect.Effect<Known, never, R> => {
  // one that is late is not waited for, and what the other said stays
  const inTime = (run: Effect.Effect<Ran, Error, R>) =>
    Effect.timeoutOrElse(Effect.result<Ran, Error | undefined, R>(run), {
      duration: PATIENCE,
      orElse: () => Effect.succeed(Result.fail(undefined)),
    });
  return Effect.all([inTime(after), inTime(before)], { concurrency: "unbounded" }).pipe(
    Effect.map((results) => {
      const ran = results.filter(Result.isSuccess).map(({ success }) => success);
      const failed = ran.filter(({ data }) => data !== undefined);
      // the run after its block comes first: it is right more often
      const { halted: _, ...likely } = failed.find(fitting) ?? failed[0] ?? {};
      const lost = results.filter(Result.isFailure).map(({ failure }) => failure);
      if (lost.length > 0)
        return unanswered(
          lost.find((cause) => cause !== undefined),
          likely,
        );
      const [one, other] = failed;
      return one && other && fitting(one) && alike(one, other)
        ? likely
        : { ...likely, unsure: { replay: "inconclusive" } };
    }),
  );
};
