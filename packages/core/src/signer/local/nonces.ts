import { Context, Effect, Exit } from "effect";
import { type Turns, turns } from "../../internal/alive.ts";
import { chainId as transportChainId } from "../../internal/chainId.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Transport from "../../transport/service.ts";
import type * as Signer from "../Signer.ts";
import * as Counter from "./counter.ts";
import { Held } from "./deliver.ts";
import * as Refusals from "../refusals.ts";

// Their types are declared in the file of their module, `Signer`, which gives the value
// `Nonces` under the name of its type.
export type Nonces = Signer.Nonces;
export type { LocalOptions } from "../Signer.ts";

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
  readonly permits: Turns;
  /** The sends asked for and not over yet, those that wait included. */
  asked: number;
}

/** What becomes of the nonces of a send once it is over. */
const ended = (
  counter: Counter.Counter,
  nonce: number,
  count: number,
  exit: Exit.Exit<unknown, unknown>,
) =>
  Effect.sync(() => {
    if (Exit.isSuccess(exit)) return Counter.used(counter, nonce, count);
    Counter.release(counter, nonce, count);
    if (!Counter.isRefused(exit)) Counter.doubt(counter);
  });

/** One send, at the next nonce of the counter. */
const attempt = <A, E, R>(
  counter: Counter.Counter,
  count: number,
  send: (nonce: number) => Effect.Effect<A, E, R>,
) =>
  Effect.andThen(
    Counter.settle(counter),
    Effect.acquireUseRelease(
      Effect.sync(() => Counter.take(counter, count)),
      send,
      (nonce, exit) => ended(counter, nonce, count, exit),
    ),
  );

/**
 * Sends an empty transaction at each nonce given back that accepted
 * transactions wait behind, or at each one below `held`, which a node takes nothing above. A hole
 * that cannot be filled stays one: that is logged, and is not the failure of the send that found
 * it.
 */
const fill = Effect.fnUntraced(
  function* (counter: Counter.Counter, chainId: number, held?: number) {
    const filler = yield* Filler;
    if (filler === undefined) return;
    const gaps =
      held === undefined
        ? yield* Counter.gaps(counter)
        : counter.holes.filter((hole) => hole < held);
    for (const nonce of gaps) {
      const filling = Effect.andThen(
        Effect.logWarning(
          `The nonce ${nonce} of ${counter.account} on chain ${chainId} was given back, and transactions above it wait: an empty transaction is sent in its place`,
        ),
        filler(nonce),
      );
      yield* Effect.acquireUseRelease(
        Effect.sync(() => Counter.claim(counter, nonce)),
        (claimed) => (claimed ? filling : Effect.void),
        (claimed, exit) => {
          if (!claimed) return Effect.void;
          // it sent nothing: another send came to the nonce first, and was accepted there, or cut
          const isLeft = Exit.isSuccess(exit) && exit.value === undefined;
          return isLeft
            ? Effect.sync(() => Counter.release(counter, nonce))
            : ended(counter, nonce, 1, exit);
        },
      );
    }
  },
  (filled, counter, chainId, _held?: number) =>
    Effect.catch(filled, (error) =>
      Effect.logWarning(
        `A nonce of ${counter.account} on chain ${chainId} could not be filled`,
        error,
      ),
    ),
);

/** The strategies of this file: they take their nonces from the counter of the signer. */
const ours = new WeakSet<Nonces>();

/** Whether a strategy is one of this file, which fails with nothing of its own. */
export const isOurs = (nonces: Nonces): nonces is Signer.BuiltInNonces => ours.has(nonces);

/** Whether a strategy is one of a program, with a count of its own. */
export const isElsewhere = (nonces: Nonces): boolean => !isOurs(nonces);

/**
 * Up to `inFlight` sends of an account at once. A send takes its nonce when
 * its turn comes: the lowest one given back, then the next of the counter.
 */
const strategy = (inFlight: number, gap: "fill" | "leave"): Signer.BuiltInNonces => {
  const flights = new WeakMap<Counter.Counter, Flight>();
  const flightOf = (counter: Counter.Counter): Flight => {
    const flight = flights.get(counter) ?? { permits: turns(inFlight), asked: 0 };
    flights.set(counter, flight);
    return flight;
  };
  const nonces: Signer.BuiltInNonces = {
    use: Effect.fnUntraced(function* <A, E, R>(
      account: Address.Address,
      chainId: number,
      count: number,
      send: (nonce: number) => Effect.Effect<A, E, R>,
    ) {
      const counter = yield* Counter.of(account, chainId);
      const flight = flightOf(counter);
      const sending = (nonce: number) =>
        gap === "fill"
          ? Effect.provideService(send(nonce), Held, fill(counter, chainId, nonce))
          : send(nonce);
      /** Whether this signer sent nothing at its nonce, by the time `send` failed. */
      let isUnsent = false;
      const once = attempt(counter, count, (nonce) =>
        Effect.tapError(sending(nonce), () =>
          Effect.sync(() => {
            isUnsent = Counter.isUnsent(counter, nonce);
          }),
        ),
      );
      const exit = yield* Effect.acquireUseRelease(
        Effect.sync(() => flight.asked++),
        () =>
          once.pipe(
            // The account was used elsewhere: once more, from the node's count. Unless this signer sent
            // something there, and `send` went on with bytes of its own: that may be what is mined.
            Effect.catchIf(
              (error) => isUnsent && Refusals.of(error) === "nonceTooLow",
              () => once,
            ),
            flight.permits,
            Effect.exit,
          ),
        () => Effect.sync(() => flight.asked--),
      );
      // Nothing else to send: a hole left now is a hole nobody comes to take. What was cut has
      // seconds to arrive before its nonce is one: a send that was accepted does not wait for that.
      if (gap === "fill" && flight.asked === 0) {
        // It takes a place, as a send does: the next one looks whether the server stopped it.
        const filling = flight.permits(fill(counter, chainId));
        yield* counter.cut.length === 0 ? filling : Effect.forkDetach(filling);
      }
      return yield* exit;
    }),
  };
  ours.add(nonces);
  return nonces;
};

export const Nonces: {
  /**
   * One transaction of an account is sent at a time, also with `concurrency: 20`: the next one waits
   * until the node took the one before it. The default.
   */
  readonly serial: Signer.BuiltInNonces;
  /**
   * Up to `inFlight` at a time. A refused one leaves a hole, which the next send takes first, and
   * nothing above it is mined until then. `gap` says what to do when no send is left to take it:
   * `"fill"` pays the gas of an empty transaction of the account to itself, `"leave"` sends nothing,
   * and what is above waits until you send at that nonce.
   */
  readonly pipelined: (options: {
    readonly inFlight: number;
    readonly gap: "fill" | "leave";
  }) => Signer.BuiltInNonces;
  /**
   * Forgets all that was sent for an account on the chain of the transport in context: the next
   * nonce is the node's count. For a chain that was taken back on purpose, by `Anvil.revert` in a
   * test. The next send may take the nonce of a payment that still waits, so it is not the way out
   * of a missing nonce: send something at that one. A strategy of your own has its own count,
   * which stays as it is.
   *
   * ```text
   * RPC   eth_getTransactionCount(account, "pending"), at the next send
   * ```
   */
  readonly reset: (
    account: Address.Address,
  ) => Effect.Effect<void, Transport.Error, Transport.Transport>;
} = {
  // One at a time, a nonce given back is the next one taken. No hole is left behind, but by a send
  // that delegates: it needs two in a row.
  serial: strategy(1, "leave"),
  pipelined: ({ inFlight, gap }) => strategy(inFlight >= 1 ? Math.floor(inFlight) : 1, gap),
  reset: (account) =>
    Effect.flatMap(transportChainId, (chainId) =>
      Effect.map(Counter.of(account, chainId), Counter.reset),
    ),
};
