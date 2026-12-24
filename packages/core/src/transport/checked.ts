/**
 * The chain of a transport, checked against the one it was given for: by the layer of a chain,
 * and by a merged transport for each of its members. Nothing is asked when it is built.
 *
 * ```text
 * the first request    eth_chainId, asked once for all who come before its answer
 *   a read             leaves with it, and its answer is given once the chain is the right one
 *   anything else      leaves after it: nothing is sent, signed or asked on another chain
 * the right chain      nothing is asked again
 * another chain        the failure of every request but eth_chainId, which says that chain
 * no such method       the node is not contradicted: its requests go on
 * no answer            the failure of the requests that waited. The next one asks again
 * ```
 */
import { Deferred, Effect, Result } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { ask } from "../internal/ask.ts";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { refusesAll } from "./failures.ts";
import { isRead } from "./methods.ts";
import { mismatch } from "./mismatch.ts";
import { type Error, Transport } from "./service.ts";
import type { Through } from "./through.ts";

/** Whether a node answered, with an error: it was reached, and spoke for itself. */
const spoke = (error: Error): boolean => error._tag === "RpcError" && !refusesAll(error);

/**
 * A way to send calls to the transport `name`, given for `chain`, whose node is asked its chain
 * with `request`. All that is sent through it shares the one answer.
 */
export const checked = (
  chain: Chain.Any,
  name: string,
  request: Transport["Service"]["request"],
): Through => {
  /** Whether the node said its chain, or said that it cannot: it is not asked again. */
  let known = false;
  /** The chain it is on, where it said another one. */
  let other: number | undefined;
  /** The one question, for all who are first together. */
  let asking: Effect.Effect<Result.Result<number, Error>> | undefined;

  /** Asks the question, and gives what waits for its answer. */
  const asked = Effect.suspend(() => {
    if (asking !== undefined) return Effect.succeed(asking);
    const answer = Deferred.makeUnsafe<Result.Result<number, Error>>();
    asking = Deferred.await(answer);
    const question = ask(ethChainId()).pipe(
      Effect.provideService(Transport, { request }),
      Effect.result,
      Effect.flatMap((said) => {
        if (Result.isSuccess(said)) {
          known = true;
          if (said.success !== chain.id) other = said.success;
        } else if (spoke(said.failure)) {
          known = true;
        } else {
          asking = undefined;
        }
        return Deferred.succeed(answer, said);
      }),
    );
    // The question is no caller's own: one who gives up does not take the answer from the others.
    // It leaves before what comes after it.
    return Effect.as(Effect.forkDetach(question, { startImmediately: true }), asking);
  });
  const answer = Effect.flatten(asked);

  /** What the answer means for a request that waited for it. */
  const passed = (said: Result.Result<number, Error>): Effect.Effect<void, Error> =>
    other !== undefined
      ? Effect.fail(mismatch(chain, name, other))
      : known
        ? Effect.void
        : Effect.fail((said as Result.Failure<number, Error>).failure);

  return (send) => (method, params) =>
    Effect.suspend(() => {
      if (known) {
        return other === undefined || method === "eth_chainId"
          ? send(method, params)
          : Effect.fail(mismatch(chain, name, other));
      }
      // The question is the request: its answer is the one the node gave.
      if (method === "eth_chainId") {
        return Effect.flatMap(answer, (said) =>
          Result.isSuccess(said)
            ? Effect.succeed(`0x${said.success.toString(16)}`)
            : Effect.fail(said.failure),
        );
      }
      if (!isRead(method)) {
        return Effect.flatMap(answer, (said) =>
          Effect.andThen(
            passed(said),
            Effect.suspend(() => send(method, params)),
          ),
        );
      }
      return Effect.flatMap(asked, (waiting) =>
        Effect.flatMap(Effect.result(send(method, params)), (got) =>
          Effect.flatMap(waiting, (said) => {
            const outcome = Effect.fromResult(got);
            // Neither was answered: the failure is that of the request.
            return !known && Result.isFailure(got) && !spoke(got.failure)
              ? outcome
              : Effect.andThen(passed(said), outcome);
          }),
        ),
      );
    });
};
