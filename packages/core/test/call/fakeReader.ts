import { Effect } from "effect";
import { Call, type Hex, type Revert, Transport } from "../../src/index.ts";

type Answer = Effect.Effect<Hex.Hex, Revert.Unknown | Transport.Error>;

/**
 * A reader a test writes: it records every request it is given, and answers
 * each with what `answer` says. No node is asked: a request to the transport
 * fails the test.
 */
export const make = (answer: (request: Call.Request) => Answer | Hex.Hex) => {
  const requests: Array<Call.Request> = [];
  const reader: Call.How = {
    call: (request) =>
      Effect.suspend(() => {
        requests.push(request);
        const answered = answer(request);
        return typeof answered === "string" ? Effect.succeed(answered) : answered;
      }),
  };
  return {
    /** Every request the reader was given, in order. */
    requests: requests as ReadonlyArray<Call.Request>,
    /** Runs an effect whose reads go to this reader. */
    provide: <A, E>(
      effect: Effect.Effect<A, E, Transport.Transport | Call.Reader>,
    ): Effect.Effect<A, E> =>
      effect.pipe(
        Effect.provide(Call.reader(reader)),
        Effect.provideService(
          Transport.Transport,
          Transport.Transport.of({
            request: (method) => Effect.die(`a fake reader asks no node: ${method} was called`),
          }),
        ),
      ),
  };
};
