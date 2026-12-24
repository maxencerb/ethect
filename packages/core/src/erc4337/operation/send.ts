/**
 * Handing a signed operation to the bundler.
 *
 * ```text
 * it takes it, or has it: "already known"          the hash
 * no answer, or "too many requests"                the same bytes again, for two minutes
 * it refuses it                                    the refusal: nothing is on its way
 *   an answer was lost before, or the nonce is     the node is asked who used the nonce
 *   used, or the account is there (AA10)             this operation, or nobody    the hash
 *                                                    another one                  the refusal
 * it does not say: no answer in the end, one       the hash, and a warning in the log
 * that cannot be read, an error of its own
 * ```
 *
 * A failure says that nothing was sent. In doubt the hash is given, and who waits for it finds
 * out what became of the operation: it is never signed again on a guess.
 */
import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { sendUserOperation } from "../../rpc/namespaces/BundlerRpc.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import { again, unanswered } from "../../signer/local/deliver.ts";
import type * as Transport from "../../transport/service.ts";
import { Bundler } from "../bundler/service.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import type { UserOperation } from "../UserOperation.ts";
import { asked } from "./asked.ts";
import { fateOf } from "./fate.ts";
import { deploys } from "./forms.ts";
import { hash } from "./hash.ts";
import { heldBy } from "./reads.ts";
import { isCertain, type UserOperationRefused } from "./refused.ts";
import { signed } from "./wire.ts";

type Failure = UserOperationRefused | AbiError | Transport.Error;

/** Whether the same bytes may get another answer: none came, or it says to wait. */
const passing = (error: UserOperationRefused | Transport.Error): boolean =>
  error._tag === "TransportError"
    ? unanswered(error)
    : error._tag === "RpcError" && error.reason._tag === "LimitExceeded";

/** What an operation that ran is refused with: its nonce is used, or its account is there. */
export const isSpent = (error: UserOperationRefused | RpcError) =>
  error._tag === "UserOperationRefused" && (error.reason === "Nonce" || error.code === "AA10");

/** The same as {@link send}, for an operation that was prepared at the block `since`. */
export const sent = (
  entryPoint: EntryPoint,
  operation: UserOperation,
  since: Effect.Effect<bigint, Transport.Error, Transport.Transport> = ask(blockNumber()),
): Effect.Effect<Hash.Hash, Failure, Bundler | Transport.Transport> =>
  Effect.gen(function* () {
    const { chainId } = yield* Bundler;
    const { sender, nonce } = operation;
    const on = { entryPoint, chainId };
    const id = yield* hash(operation, on);
    const wire = yield* signed(operation, entryPoint);
    let lost = false;

    /** The hash of an operation that may be on its way, or not. */
    const maybe = (why: string) =>
      Effect.as(
        Effect.logWarning(
          `Nobody can say whether the operation ${id} is on its way (${why}). Its calls are not to be sent again before the wait for it says that it is over`,
        ),
        id,
      );

    /** A refusal, unless the chain says that the operation ran, or may have been taken before. */
    const unlessItRan = (refusal: UserOperationRefused | RpcError) =>
      Effect.flatMap(since, (since) =>
        fateOf({ entryPoint, sender, nonce, hash: id, since, deploys: deploys(operation) }),
      ).pipe(
        Effect.map(({ _tag }) => _tag),
        // a node that does not say proves nothing
        Effect.catch(() => Effect.succeed("open" as const)),
        Effect.flatMap((fate) => {
          if (fate === "ran") return Effect.succeed(id);
          return fate === "open" && (lost || isSpent(refusal))
            ? maybe(refusal.message)
            : Effect.fail(refusal);
        }),
      );

    return yield* asked(
      Effect.tapError(ask(sendUserOperation(wire, entryPoint.address)), (error) =>
        Effect.sync(() => {
          lost ||= unanswered(error);
        }),
      ),
      operation,
      on,
      heldBy(sender, entryPoint),
    ).pipe(
      Effect.retry({ while: passing, schedule: again }),
      Effect.as(id),
      Effect.catch((error): Effect.Effect<Hash.Hash, Failure, Transport.Transport> => {
        if (error._tag === "TransportError") {
          return unanswered(error) ? maybe(error.message) : Effect.fail(error);
        }
        const answer = error._tag === "RpcError" ? error : error.cause;
        if (answer !== undefined && /already known/i.test(answer.message)) {
          return Effect.succeed(id);
        }
        return answer !== undefined && !isCertain(answer)
          ? maybe(`the bundler said: ${answer.message}`)
          : unlessItRan(error);
      }),
    );
  });

/**
 * Hands a signed operation to the bundler, and gives its hash: it is on its way to a block. It
 * fails with `UserOperation.Refused` when the bundler does not take it.
 *
 * A failure says that nothing was sent. With no answer, the same bytes are sent again for two
 * minutes. When nobody can say in the end whether the bundler took it, its hash is given too, with
 * a warning in the log.
 *
 * ```text
 * service   Bundler, Transport
 * RPC       to the bundler: eth_sendUserOperation
 *           to the node, when it is refused: eth_blockNumber, eth_call for the nonce, and
 *           eth_getLogs when it is used, since that may be by this very operation. eth_getCode
 *           for one that deploys its account
 * ```
 */
export const send = (
  entryPoint: EntryPoint,
  operation: UserOperation,
): Effect.Effect<Hash.Hash, Failure, Bundler | Transport.Transport> => sent(entryPoint, operation);
