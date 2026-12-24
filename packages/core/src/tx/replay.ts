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
 * change which error it gives.
 */
import { Effect, Result } from "effect";
import type { RpcError } from "../errors/RpcError.ts";
import { ask } from "../internal/ask.ts";
import type * as Hex from "../primitives/Hex.ts";
import { call } from "../rpc/namespaces/eth/execution.ts";
import type { Error, Transport } from "../transport/service.ts";
import type { Known } from "./declared.ts";

/** What one run did. */
interface Ran {
  /** What it reverted with. `"0x"` when it failed another way, and nothing when it passed. */
  readonly data?: Hex.Hex;
  /** What the node said of a run that failed another way, or why there was no run. */
  readonly cause?: Error;
}

/**
 * The words of a run that failed and did not revert: out of gas, an invalid opcode. reth and anvil
 * say "EVM error" before most of them, and Geth's words are those of the other clients.
 */
const halted = ({ message }: RpcError): boolean =>
  /^EVM error|out of gas|invalid (opcode|jump)|stack (underflow|limit)|return data out of bounds|code size/i.test(
    message,
  );

/** The words of a node that no longer has the state of a block. */
const forgotten = ({ message }: Error): boolean =>
  /missing trie node|\bstate\b.*\b(available|found|pruned)|archive/i.test(message);

/** Runs a call. It fails when the node could not run it. */
export const runs = (...params: Parameters<typeof call>): Effect.Effect<Ran, Error, Transport> =>
  ask(call(...params)).pipe(
    Effect.as<Ran>({}),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data = "0x" }) =>
      Effect.succeed<Ran>({ data }),
    ),
    Effect.catchTag("RpcError", (cause) =>
      halted(cause) ? Effect.succeed<Ran>({ data: "0x", cause }) : Effect.fail(cause),
    ),
  );

/** What is known when the node could not run it both times: `ran` is the one time it did. */
export const unanswered = (cause?: Error, ran: Ran = {}): Known => ({
  ...ran,
  ...(cause && { cause }),
  unsure: { replay: "unanswered", ...(cause && forgotten(cause) && { hint: "state" }) },
});

/** What the run before its block and the run after it say together. */
export const twice = <R>(
  before: Effect.Effect<Ran, Error, R>,
  after: Effect.Effect<Ran, Error, R>,
): Effect.Effect<Known, never, R> =>
  Effect.all([Effect.result(after), Effect.result(before)], { concurrency: "unbounded" }).pipe(
    Effect.map((results) => {
      const ran = results.filter(Result.isSuccess).map(({ success }) => success);
      // the run after its block comes first: it is right more often
      const likely = ran.find(({ data }) => data !== undefined) ?? {};
      const lost = results.find(Result.isFailure);
      if (lost !== undefined) return unanswered(lost.failure, likely);
      return likely.data !== undefined && ran.every(({ data }) => data === likely.data)
        ? likely
        : { ...likely, unsure: { replay: "inconclusive" } };
    }),
  );
