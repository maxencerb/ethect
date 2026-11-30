import { Context, Effect, Exit, Option, Predicate, Semaphore } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Transport from "../../transport/service.ts";
import * as Counter from "./counter.ts";
import * as Refusals from "./refusals.ts";

/**
 * Hands out nonces, and decides how many transactions may be on their way at once.
 * `use` runs `send` with the next nonce of the account. If `send` fails, the nonce is given back.
 */
export interface Nonces {
  readonly use: <A, E, R>(
    account: Address.Address,
    chainId: number,
    send: (nonce: number) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Transport.Error, R | Transport.Transport>;
}

/** Sends something at a nonce nothing else will take. */
type Fill = (nonce: number) => Effect.Effect<unknown, unknown, Transport.Transport>;

/**
 * How a hole is filled. The signer of an account says, around each `use`, how
 * it sends an empty transaction to itself at a nonce. A strategy that is told
 * nothing leaves its holes.
 */
export const Filler: Context.Reference<Fill | undefined> = Context.Reference<Fill | undefined>(
  "@ethect/core/Signer/Nonces/Filler",
  { defaultValue: () => undefined },
);

/** The sends of one counter under one strategy. */
interface Flight {
  /** One permit per send that may be on its way. */
  readonly permits: Semaphore.Semaphore;
  /** The sends asked for and not over yet, those that wait included. */
  asked: number;
}

/**
 * Whether a send ended on a refusal that leaves no doubt: nothing went out,
 * and the nonce is as free as before. No answer, a nonce the node says is
 * used, a send cut short: only the node knows where the account stands then.
 */
const refused = (exit: Exit.Exit<unknown, unknown>): boolean =>
  Option.match(Exit.findErrorOption(exit), {
    onNone: () => false,
    onSome: (error) =>
      !Predicate.isTagged(error, "TransportError") && Refusals.of(error) !== "nonceTooLow",
  });

/** What becomes of a nonce once its send is over. */
const settle = (counter: Counter.Counter, nonce: number, exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return Counter.accepted(counter, nonce);
  Counter.release(counter, nonce);
  if (!refused(exit)) Counter.doubt(counter);
};

/** One send, at the next nonce of the counter. */
const attempt = <A, E, R>(
  counter: Counter.Counter,
  send: (nonce: number) => Effect.Effect<A, E, R>,
) =>
  Effect.flatMap(Counter.take(counter), (nonce) =>
    Effect.onExit(send(nonce), (exit) => Effect.sync(() => settle(counter, nonce, exit))),
  );

/**
 * Sends an empty transaction at each nonce given back that accepted
 * transactions wait behind. A hole that cannot be filled stays one: that is
 * logged, and is not the failure of the send that found it.
 */
const fill = (counter: Counter.Counter, chainId: number) =>
  Effect.gen(function* () {
    const filler = yield* Filler;
    if (filler === undefined) return;
    for (const nonce of yield* Counter.gaps(counter)) {
      if (!Counter.claim(counter, nonce)) continue;
      yield* Effect.logWarning(
        `The nonce ${nonce} of ${counter.account} on chain ${chainId} was given back, and transactions above it were accepted: an empty transaction is sent in its place`,
      );
      yield* Effect.onExit(filler(nonce), (exit) =>
        Effect.sync(() => settle(counter, nonce, exit)),
      );
    }
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning(
        `A nonce of ${counter.account} on chain ${chainId} could not be filled`,
        error,
      ),
    ),
  );

/**
 * Up to `inFlight` sends of an account at once. A send takes its nonce when
 * its turn comes: the lowest one given back, then the next of the counter.
 */
const strategy = (inFlight: number, gap: "fill" | "leave"): Nonces => {
  const flights = new WeakMap<Counter.Counter, Flight>();
  const flightOf = (counter: Counter.Counter): Flight => {
    const flight = flights.get(counter) ?? { permits: Semaphore.makeUnsafe(inFlight), asked: 0 };
    flights.set(counter, flight);
    return flight;
  };
  return {
    use: (account, chainId, send) =>
      Effect.gen(function* () {
        const counter = yield* Counter.of(account, chainId);
        const flight = flightOf(counter);
        const once = attempt(counter, send);
        const exit = yield* Effect.acquireUseRelease(
          Effect.sync(() => flight.asked++),
          () =>
            once.pipe(
              // The account was used elsewhere: once more, from the node's count.
              Effect.catchIf(
                (error) => Refusals.of(error) === "nonceTooLow",
                () => once,
              ),
              Semaphore.withPermit(flight.permits),
              Effect.exit,
            ),
          () => Effect.sync(() => flight.asked--),
        );
        // Nothing else to send: a hole left now is a hole nobody comes to take.
        if (gap === "fill" && flight.asked === 0) yield* fill(counter, chainId);
        return yield* exit;
      }),
  };
};

export const Nonces: {
  /** One transaction of an account at a time. The default. */
  readonly serial: Nonces;
  /**
   * Up to `inFlight` at a time. A refused one leaves a hole, which the next send takes first.
   * `gap` says what to do with a hole nothing came to take: `"fill"` (the default) sends an
   * empty transaction to self at that nonce, `"leave"` does nothing.
   */
  readonly pipelined: (options: {
    readonly inFlight: number;
    readonly gap?: "fill" | "leave";
  }) => Nonces;
} = {
  // One at a time, a nonce given back is the next one taken: no hole is ever left behind.
  serial: strategy(1, "leave"),
  pipelined: ({ inFlight, gap = "fill" }) =>
    strategy(inFlight >= 1 ? Math.floor(inFlight) : 1, gap),
};

/** What a signer that signs here can be told. */
export interface LocalOptions {
  readonly nonces?: Nonces;
}
