/**
 * The loop of a wallet with a person in front of it.
 *
 * ```text
 * a proposal    onProposal   one question at a time, of the two kinds together
 * a request     onRequest
 * a read        answered at once, beside the question: nobody has to be asked
 *
 * nobody waits for an answer any more      the handler is interrupted, and what it shows closes
 * the handler has begun to answer          it goes on to its end, whatever closes meanwhile
 * that answer fails, and nobody waits      it has 5 seconds to say why, then it is interrupted
 * the handler fails, or breaks             it is logged, and the next one is heard
 * it ends, and the question still waits    the same
 * nobody waits once its turn comes         its handler does not run
 * ```
 */
import { Effect, Latch, Semaphore, Stream } from "effect";
import type * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import { answer } from "./handle.ts";
import { type Proposal, type Request, Wallet } from "./service.ts";

/** How long a handler has to say why its answer failed, when nobody waits for another one. */
const SAYING = "5 seconds";

/** Marks that a handler gives its answer, for as long as that does not fail. */
type Answering = <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** Whether nobody waits for an answer any more, as it is now. */
const isOver = (over: Effect.Effect<void>): Effect.Effect<boolean> =>
  Effect.raceFirst(Effect.as(over, true), Effect.as(Effect.yieldNow, false));

/** Runs a handler for as long as somebody waits for its answer. */
const heard = <R>(
  what: string,
  over: Effect.Effect<void>,
  handler: (answering: Answering) => Effect.Effect<unknown, unknown, R>,
): Effect.Effect<void, never, R> =>
  Effect.suspend(() => {
    /** Closed while it gives its answer, and from then on: open again when that failed. */
    const silent = Latch.makeUnsafe(true);
    const answering: Answering = (work) =>
      Effect.suspend(() => {
        silent.closeUnsafe();
        return Effect.onError(work, () => Effect.sync(() => silent.openUnsafe()));
      });
    const ended = Effect.gen(function* () {
      // a yes that failed may have ended the question: its app was told why
      if (!silent.isOpen() || (yield* isOver(over))) return;
      yield* Effect.logWarning(
        `${what} was not answered: its handler ended, and the question still waits`,
      );
    });
    const left = Effect.gen(function* () {
      yield* over;
      if (silent.isOpen()) return;
      // Its own answer ends the wait as well, and what it does after that is still to be done.
      yield* silent.await;
      yield* Effect.sleep(SAYING);
    });
    return Effect.raceFirst(Effect.andThen(handler(answering), ended), left);
  }).pipe(
    Effect.asVoid,
    Effect.catchCause((cause) =>
      Effect.flatMap(isOver(over), (isOver) =>
        Effect.logError(
          isOver
            ? `${what} is over, and its handler did not come to its end`
            : `${what} was not answered: its handler did not come to its end, and the question still waits`,
          cause,
        ),
      ),
    ),
  );

/**
 * Runs a wallet: `onProposal` for each app that asks for a session, and `onRequest` for each thing
 * one asks, the first one first. Each has the person asked, then answers. It runs until it is
 * interrupted.
 *
 * One question is open at a time: the next one comes when the handler of this one ended. A handler
 * that has yet to answer is interrupted when the app leaves, time runs out or another tab answers.
 * An answer that has begun goes on. What only reads the wallet is answered at once, and is no question.
 *
 * A handler that fails is logged, and the next question comes. What it did not answer is not
 * refused: it waits until its time is over, and is asked again when the wallet next starts.
 */
export const run = <R1, R2>(handlers: {
  readonly onProposal: (proposal: Proposal) => Effect.Effect<unknown, unknown, R1>;
  readonly onRequest: (request: Request) => Effect.Effect<unknown, unknown, R2>;
}): Effect.Effect<
  never,
  never,
  Wallet | Signer.Signer | Signer.Sender | Transport.Chains | R1 | R2
> =>
  Wallet.use(({ proposals, requests }) => {
    const isRead = ({ ask }: Request) => ask._tag === "Read";
    /** A yes to an app that comes up over a transaction would be a yes to the transaction. */
    const screen = Semaphore.makeUnsafe(1);
    const inTurn = <R>(over: Effect.Effect<void>, question: Effect.Effect<void, never, R>) =>
      Effect.flatMap(isOver(over), (isOver) => (isOver ? Effect.void : question)).pipe(
        Semaphore.withPermit(screen),
      );
    const onProposal = (proposal: Proposal) =>
      heard(`A proposal of ${proposal.app.name}`, proposal.over, (answering) =>
        handlers.onProposal({
          ...proposal,
          approve: (offer) => answering(proposal.approve(offer)),
          reject: answering(proposal.reject),
        }),
      );
    const onRequest = (request: Request) =>
      heard(`${request.method} of ${request.session.app.name}`, request.over, (answering) =>
        handlers.onRequest({
          ...request,
          answerWith: (work) => answering(request.answerWith(work)),
          reject: answering(request.reject),
        }),
      );
    return Effect.all(
      [
        Stream.runForEach(proposals, (proposal) => inTurn(proposal.over, onProposal(proposal))),
        requests.pipe(
          Stream.filter(isRead),
          Stream.mapEffect(answer, { concurrency: "unbounded" }),
          Stream.runDrain,
        ),
        requests.pipe(
          Stream.filter((request) => !isRead(request)),
          Stream.runForEach((request) => inTurn(request.over, onRequest(request))),
        ),
      ],
      { concurrency: "unbounded", discard: true },
    );
  }).pipe(Effect.andThen(Effect.never));
