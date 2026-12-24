/**
 * The loop of a wallet with a person in front of it.
 *
 * ```text
 * a proposal    onProposal, one at a time
 * a read        answered at once, beside the others: nobody has to be asked
 * a request     onRequest, one at a time
 *
 * nobody waits for an answer any more      the handler is interrupted, and what it shows closes
 * the handler has begun to answer          it goes on to its end, whatever closes meanwhile
 * the handler fails, or breaks             it is logged, and the next one is heard
 * ```
 */
import { Effect, Stream } from "effect";
import type * as Signer from "@ethect/core/Signer";
import type * as Transport from "@ethect/core/Transport";
import { answer } from "./handle.ts";
import { type Proposal, type Request, Wallet } from "./service.ts";

/** Marks that a handler gives its answer, for as long as that does not fail. */
type Answering = <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** Runs a handler for as long as somebody waits for its answer. */
const heard = <R>(
  what: string,
  over: Effect.Effect<void>,
  handler: (answering: Answering) => Effect.Effect<unknown, unknown, R>,
): Effect.Effect<void, never, R> =>
  Effect.suspend(() => {
    let answers = false;
    const answering: Answering = (work) =>
      Effect.suspend(() => {
        answers = true;
        return Effect.onError(work, () => Effect.sync(() => void (answers = false)));
      });
    // Its own answer ends the wait as well, and what it does after that is still to be done.
    const left = Effect.andThen(
      over,
      Effect.suspend(() => (answers ? Effect.never : Effect.void)),
    );
    return Effect.raceFirst(handler(answering), left);
  }).pipe(
    Effect.asVoid,
    Effect.catchCause((cause) =>
      Effect.logError(`${what} was not answered: its handler did not come to its end`, cause),
    ),
  );

/**
 * Runs a wallet: `onProposal` for each app that asks for a session, and `onRequest` for each thing one
 * asks, the first one first. Each has the person asked, then answers. It runs until it is interrupted.
 *
 * One question of each kind is open at a time. A handler is interrupted once nobody waits for its
 * answer: the app is gone, the time is over, or another tab answered. What only reads the wallet is
 * answered at once, and is no question.
 *
 * A handler that fails is logged, and the next question comes. What it did not answer is not refused:
 * it waits until its time is over, and is asked again when the wallet next starts.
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
        Stream.runForEach(proposals, onProposal),
        requests.pipe(
          Stream.filter(isRead),
          Stream.mapEffect(answer, { concurrency: "unbounded" }),
          Stream.runDrain,
        ),
        requests.pipe(
          Stream.filter((request) => !isRead(request)),
          Stream.runForEach(onRequest),
        ),
      ],
      { concurrency: "unbounded", discard: true },
    );
  }).pipe(Effect.andThen(Effect.never));
