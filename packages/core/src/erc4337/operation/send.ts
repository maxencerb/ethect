/**
 * Handing a signed operation to the bundler.
 *
 * ```text
 * it takes it, or has it: "already known"          the hash
 * no answer, or "too many requests"                the same bytes again, until two minutes after
 *                                                  the first time. Each time has 30 seconds
 *   HTTP 429 each time, or no connection           the failure: it never took them
 * it refuses it, or HTTP 401 or 403                the refusal: nothing is on its way
 *   the nonce is used, or the account is there     the node is asked by whom
 *                                                    this operation, or nobody    the hash
 *                                                    says it
 *                                                    another one                  the refusal
 *   it may have taken it one time before           the hash, in doubt: another one that used the
 *                                                  nonce may be undone by a reorganization
 * it does not say: no answer in the end, one       the hash, in doubt, and a warning in the log
 * that cannot be read, an error of its own, the
 * hash of another operation
 * the program is interrupted before it says        the same warning: nobody is there for the hash
 * ```
 *
 * A failure says that nothing was sent. In doubt the hash is given, and who waits for it finds
 * out what became of the operation: it is never signed again on a guess.
 */
import { Cause, Effect, Exit, Option } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import { abiError } from "../../internal/abiError.ts";
import type { RpcError } from "../../errors/RpcError.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { ask } from "../../internal/ask.ts";
import { now } from "../../internal/now.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { sendUserOperation } from "../../rpc/namespaces/BundlerRpc.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import { again } from "../../signer/local/deliver.ts";
import type { SignerError } from "../../signer/errors.ts";
import { isRefusal } from "../../signer/refusals.ts";
import { isGone, isRateLimited, isUntaken } from "../../transport/failures.ts";
import type * as Transport from "../../transport/service.ts";
import type * as Tx from "../../tx/Tx.ts";
import { besideSend } from "../../tx/unsent.ts";
import { callsOnChain } from "../bundler/onChain.ts";
import { Bundler, ask as toBundler } from "../bundler/service.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import type { UserOperation } from "../UserOperation.ts";
import { asked } from "./asked.ts";
import { fateOf, FURTHER, unreadBecause } from "./fate.ts";
import { deploys } from "./forms.ts";
import { hash } from "./hash.ts";
import { heldIn } from "./pending.ts";
import { heldBy } from "./reads.ts";
import { isCertain, type UserOperationRefused } from "./refused.ts";
import { signed } from "./wire.ts";

type Failure = UserOperationRefused | AbiError | Transport.Error;

/** How long one answer is waited for, in milliseconds. A bundler may take an operation and hang. */
const ATTEMPT = 30_000;

/** How long an operation is given again and again, from the first time. */
const PATIENCE = 120_000;

/** The longest pause between two times: with less than that left, there is no next one. */
const PAUSE = 5_000;

/** Whether a failure says that this operation was not taken, by what every sender reads in it. */
const isUnsent = (error: Transport.Error): boolean => isRefusal(error, "eth_sendUserOperation");

/** Whether the same bytes may get another answer: none came, or it says to wait. */
const isPassing = (error: UserOperationRefused | Transport.Error): boolean => {
  if (error._tag === "UserOperationRefused") return false;
  if (isRateLimited(error) || isGone(error)) return true;
  return error._tag === "TransportError" ? !isUnsent(error) : error.reason._tag === "LimitExceeded";
};

/** Whether the bundler may have taken the operation all the same. */
const isLost = (error: UserOperationRefused | Transport.Error): boolean =>
  error._tag !== "UserOperationRefused" && isPassing(error) && !isUnsent(error);

/** What an operation that ran is refused with: its nonce is used, or its account is there. */
export const isSpent = (error: UserOperationRefused | RpcError) =>
  error._tag === "UserOperationRefused" && (error.reason._tag === "Nonce" || error.code === "AA10");

const isKnown = ({ message }: RpcError): boolean => /already known/i.test(message);

/** An answer that comes in time, or none. */
const within = <A, R>(
  millis: number,
  answer: Effect.Effect<A, Transport.Error, R>,
): Effect.Effect<A, Transport.Error, R> =>
  Effect.timeoutOrElse(answer, {
    duration: millis,
    orElse: () =>
      Effect.fail(
        new TransportError({
          reason: { _tag: "ConnectionLost" },
          message: `The bundler did not answer in ${Math.round(millis / 1_000)} seconds`,
        }),
      ),
  });

/** An operation that was handed over. */
export interface Sent {
  readonly hash: Hash.Hash;
  /** Nobody can say whether the bundler has it. */
  readonly doubt: boolean;
  /** Its send was interrupted: who sent it was not given its hash. */
  readonly isCut?: boolean;
}

export interface Handing {
  /** The block it was prepared at, when that is known. */
  readonly since?: Effect.Effect<bigint, Transport.Error, Transport.Transport>;
  /** Is told its hash just before it leaves. */
  readonly goes?: (hash: Hash.Hash) => Effect.Effect<void>;
  /**
   * Is told of an operation that the bundler has, or may have, once and before anything else runs:
   * also of one whose send is interrupted.
   */
  readonly left?: (sent: Sent) => void;
  /**
   * The bundler may have another operation with this nonce. "The nonce is taken" then says that it
   * has that one: a refusal, when no block has the nonce.
   */
  readonly isBehind?: boolean;
}

/** Hands over an operation. */
export const sent = (
  entryPoint: EntryPoint,
  operation: UserOperation,
  {
    since = ask(blockNumber()),
    goes = () => Effect.void,
    left = () => undefined,
    isBehind = false,
  }: Handing = {},
): Effect.Effect<Sent, Failure, Bundler | Transport.Transport> =>
  Effect.gen(function* () {
    const { chainId } = yield* Bundler;
    const { sender, nonce } = operation;
    const on = { entryPoint, chainId };
    const id = yield* hash(operation, on);
    const sure: Sent = { hash: id, doubt: false };
    const wire = yield* signed(operation, entryPoint);
    const end = (yield* now) + PATIENCE;
    const time = Effect.map(now, (at) => end - at);
    /** Whether the bundler may have taken it one of the times before. */
    let lost = false;
    /** Whether it is asked right now. */
    let isAsked = false;

    /** The hash of an operation that may be on its way, or not. */
    const maybe = (why: string) =>
      Effect.as(
        Effect.logWarning(
          `Nobody can say whether the operation ${id} is on its way (${why}). Its calls are not to be sent again before the wait for it says that it is over`,
        ),
        { hash: id, doubt: true },
      );

    /** A refusal, unless the chain says that the operation ran, or it may have been taken before. */
    const unlessItRan = (refusal: UserOperationRefused | RpcError) =>
      Effect.flatMap(since, (since) =>
        fateOf({
          chainId,
          entryPoint,
          sender,
          nonce,
          hash: id,
          since,
          deploys: deploys(operation),
          reaches: FURTHER,
        }),
      ).pipe(
        // a node that does not say proves nothing
        Effect.catch(({ message }) =>
          Effect.succeed({ _tag: "asked", why: `the node did not say: ${message}` } as const),
        ),
        Effect.flatMap((fate) => {
          if (fate._tag === "ran") return Effect.succeed(sure);
          const isOpen = fate._tag === "open" || fate._tag === "asked";
          if (!lost && !(isOpen && isSpent(refusal) && !isBehind)) return Effect.fail(refusal);
          const why =
            fate._tag === "asked" ? fate.why : isOpen && fate.unread && unreadBecause(fate.unread);
          return maybe(why ? `${refusal.message}, and ${why}` : refusal.message);
        }),
      );

    const once = Effect.flatMap(time, (left) => {
      isAsked = true;
      return within(Math.min(ATTEMPT, left), ask(sendUserOperation(wire, entryPoint.address)));
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          isAsked = false;
          lost ||= isLost(error);
        }),
      ),
    );

    yield* goes(id);
    return yield* asked(once, operation, on, heldBy(sender, entryPoint)).pipe(
      Effect.retry({
        while: (error) => Effect.map(time, (left) => isPassing(error) && left > PAUSE),
        schedule: again,
      }),
      Effect.flatMap((said) =>
        said === id ? Effect.succeed(sure) : maybe(`the bundler answered with the hash ${said}`),
      ),
      Effect.catch((error): Effect.Effect<Sent, Failure, Transport.Transport> => {
        if (error._tag === "TransportError") {
          return lost ? maybe(error.message) : Effect.fail(error);
        }
        const answer = error._tag === "RpcError" ? error : error.cause;
        if (answer !== undefined && isKnown(answer)) return Effect.succeed(sure);
        return answer !== undefined &&
          !isCertain(answer) &&
          !(isUntaken(answer) && isUnsent(answer))
          ? maybe(`the bundler said: ${answer.message}`)
          : unlessItRan(error);
      }),
      Effect.onExit((exit) => {
        if (Exit.isSuccess(exit)) return Effect.sync(() => left(exit.value));
        return Cause.hasInterrupts(exit.cause) && (isAsked || lost)
          ? Effect.map(maybe("the send was cut"), (sent) => left({ ...sent, isCut: true }))
          : Effect.void;
      }),
    );
  });

/**
 * Gives an operation to the bundler one more time, and says whether it has it now. They are the
 * same bytes with the same hash: however often it is given, it runs once.
 */
export const given = (
  entryPoint: EntryPoint,
  operation: UserOperation,
): Effect.Effect<boolean, never, Bundler | Transport.Transport> =>
  Effect.gen(function* () {
    const { chainId } = yield* Bundler;
    const id = yield* hash(operation, { entryPoint, chainId });
    const wire = yield* signed(operation, entryPoint);
    return yield* toBundler(within(ATTEMPT, ask(sendUserOperation(wire, entryPoint.address)))).pipe(
      Effect.map((said) => said === id),
      Effect.catchTag("RpcError", (error) => Effect.succeed(isKnown(error))),
    );
  }).pipe(Effect.catch(() => Effect.succeed(false)));

/**
 * Gives a signed operation to the bundler: what `UserOperation.pending` gives, or what a send of a
 * smart account gave. It gives it back, on its way to a block: `Tx.wait` follows it. The same one
 * can be sent as often as you like, after a reload or a `Tx.Lost`: it runs once.
 *
 * It fails with `UserOperation.Refused` when the bundler does not take it, with `AbiError` when
 * `pending` holds no operation, and with `Signer.Error` when it is of another chain. A failure says
 * that this did not send it: an earlier send may have, so `Tx.isUnsent` is `false`. With no answer,
 * the same bytes are sent again for two minutes. When nobody can say in the end whether the bundler
 * took it, it succeeds, with a warning in the log.
 *
 * ```text
 * service   Bundler, Transport
 * RPC       to the bundler: eth_sendUserOperation
 *           to the node, when it is refused: eth_blockNumber, eth_call for the nonce, and
 *           eth_getLogs when it is used, since that may be by this very operation: in the last 64
 *           blocks, then 1,000, then 10,000. eth_getCode for one that deploys its account.
 *           eth_chainId before another one is said to have it, when the chain is not known
 * ```
 */
export const send = (
  pending: Tx.Pending,
): Effect.Effect<Tx.Handle, Failure | SignerError, Bundler | Transport.Transport> =>
  Effect.gen(function* () {
    const held = pending._tag === "Handle" ? yield* heldIn(pending) : Option.none();
    if (pending._tag !== "Handle" || Option.isNone(held)) {
      const what = pending._tag === "Handle" ? `handle ${pending.id}` : "transactions";
      return yield* abiError(
        "NotFound",
        `There is no operation in the ${what}: UserOperation.pending makes one that holds it`,
      );
    }
    yield* callsOnChain(yield* Bundler, pending.chainId);
    yield* sent(held.value.entryPoint, held.value.operation);
    return pending;
  }).pipe(besideSend);
