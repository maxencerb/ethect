/**
 * The chain of a transport, checked against the one it was given for: by the layer of a chain,
 * and by a merged transport for each of its members. Nothing is asked when it is built.
 *
 * ```text
 * the first request    eth_chainId, asked once for all who come before its answer, with the time
 *                      of the node and the default tries. Each waits as long as its own
 *                      `Timeout` says. Over HTTP it is a request of its own, also where calls are
 *                      batched: a batch is as late as its longest call
 *   a read             leaves beside it, and its answer is given once the chain is the right one
 *   anything else      leaves after it: nothing is sent, signed or asked on another chain
 * the right chain      nothing is asked again
 * another chain        the failure of every request but eth_chainId, which says that chain. The
 *                      next one asks again
 * no such method       the node is not contradicted: its requests go on
 * no answer            the failure of the requests that waited. The next one asks again
 * the layer released   the question ends with it, and who waits is told
 * ```
 */
import { Effect, Exit, Result, type Scope } from "effect";
import type * as Chain from "../chain/Chain.ts";
import { ask } from "../internal/ask.ts";
import * as Now from "../internal/now.ts";
import { shared } from "../internal/shared.ts";
import { chainId as ethChainId } from "../rpc/namespaces/eth/client.ts";
import { Apart } from "./apart.ts";
import { closing } from "./closed.ts";
import { refusesAll } from "./failures.ts";
import type { Here } from "./here.ts";
import { isRead } from "./methods.ts";
import { mismatch } from "./mismatch.ts";
import { isNodeFailure } from "./nodeFailure.ts";
import { type Error, Transport } from "./service.ts";
import type { Through } from "./through.ts";
import { type Node, within } from "./timeout.ts";

/** Whether a node answered, with an error: it was reached, and spoke for itself. */
const spoke = (error: Error): boolean => error._tag === "RpcError" && !refusesAll(error);

/**
 * Whether a node says that it has no `eth_chainId`: it is used unchecked, as a relay is that
 * takes transactions and nothing else. One in trouble says nothing of its chain.
 */
const cannotSay = (error: Error): boolean =>
  error._tag === "RpcError" &&
  (error.reason._tag === "MethodNotFound" ||
    error.reason._tag === "MethodNotSupported" ||
    !isNodeFailure(error));

/** What the node said when it was asked. */
type Said = Result.Result<number, Error>;

/** Why nothing passes to the node given for `chain`, after what it said of its own. */
export const refusalOf =
  (chain: Chain.Any, node: Node) =>
  (said: Said): Error | undefined => {
    if (Result.isSuccess(said)) {
      return said.success === chain.id ? undefined : mismatch(chain, node.name, said.success);
    }
    return cannotSay(said.failure) ? undefined : said.failure;
  };

/**
 * The check of the transport to `node`, given for `chain`, whose node is asked its chain with
 * `request`: how calls are sent `through` it, and what waits until the node is known to be
 * `here`. All of them share the one answer. The question ends with the scope.
 */
export const checked = Effect.fnUntraced(function* (
  chain: Chain.Any,
  node: Node,
  request: Transport["Service"]["request"],
): Effect.fn.Return<{ readonly through: Through; readonly here: Here }, never, Scope.Scope> {
  const closed = yield* closing(chain, "before the node said its chain");
  /** Whether the node said the right chain, or said that it cannot: it is not asked again. */
  let known = false;

  const refusal = refusalOf(chain, node);

  const asked = shared(
    ask(ethChainId()).pipe(
      Effect.provideService(Transport, { request }),
      Effect.provideService(Apart, true),
      Effect.raceFirst(closed),
      Effect.result,
      Effect.tap((said) => Effect.sync(() => void (known = refusal(said) === undefined))),
    ),
    (exit) => Exit.isSuccess(exit) && refusal(exit.value) === undefined,
  );

  /** Waits for the answer, for as long as whoever asks has left of its time. */
  const heard = (answer: Effect.Effect<Said>, since?: number) =>
    within(node, "eth_chainId", answer, since);

  const passed = (answer: Effect.Effect<Said>, since?: number): Here =>
    Effect.suspend(() =>
      known
        ? Effect.void
        : Effect.flatMap(heard(answer, since), (said) => {
            const error = refusal(said);
            return error === undefined ? Effect.void : Effect.fail(error);
          }),
    );

  const here: Here = Effect.suspend(() =>
    known ? Effect.void : Effect.flatMap(asked, (answer) => passed(answer)),
  );

  const through: Through = (send) => (method, params) =>
    Effect.suspend(() => {
      if (known) return send(method, params);
      // The question is the request: its answer is the one the node gave.
      if (method === "eth_chainId") {
        return Effect.flatMap(
          Effect.flatMap(asked, (answer) => heard(answer)),
          (said) =>
            Result.isSuccess(said)
              ? Effect.succeed(`0x${said.success.toString(16)}`)
              : Effect.fail(said.failure),
        );
      }
      if (!isRead(method)) {
        return Effect.andThen(
          here,
          Effect.suspend(() => send(method, params)),
        );
      }
      return Effect.flatMap(Now.now, (since) =>
        Effect.flatMap(asked, (answer) =>
          Effect.flatMap(Effect.result(send(method, params)), (got) =>
            // One that was not answered has its failure: there is nothing to check.
            Result.isFailure(got) && !spoke(got.failure)
              ? Effect.fail(got.failure)
              : Effect.andThen(passed(answer, since), Effect.fromResult(got)),
          ),
        ),
      );
    });

  return { through, here };
});
