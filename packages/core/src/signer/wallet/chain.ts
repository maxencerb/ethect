/**
 * How the wallet is brought to the chain a signature is for.
 *
 * ```text
 * eth_chainId                          before every signature: nothing the wallet said is kept
 * the chain a signature is for is another one:
 *   "switch"  wallet_switchEthereumChain, then eth_chainId again: the wallet has to be there. One
 *             that has not moved yet is asked every 100 ms, for two seconds
 *   "fail"    SignerError ChainMismatch
 * ```
 *
 * One signature at a time: the next one waits until the one before is answered, or has had its
 * minute. The minute has both questions about the chain in it, and the switch: a wallet may answer
 * none of them.
 *
 * ```text
 * its minute is over
 *   the wallet shows its prompt       it goes on waiting for the answer
 *   it is still on its way there      it does nothing more: it waits for its turn again, and starts over
 *
 * the wallet shows a prompt for the chain it is on, and the next one is for another chain
 *   SignerError RequestPending, and no switch: Rainbow signs what it shows for the chain it is on when
 *   its user approves, whatever chain the request names
 *
 * the wallet asks its user to go to another chain than the next one is for
 *   SignerError RequestPending, and no prompt: its user may agree to go first, and sign it there
 * ```
 *
 * A request is there until the wallet answers it. One that the program gave up is too, and one of
 * another signer of the same provider. One from before the page was loaded again is there and not
 * known here: the wallets keep it, and it can be moved.
 *
 * A signer that follows a connection gives it each of these answers.
 */
import { Effect, Exit, Fiber, Option, Scope, Semaphore } from "effect";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { type SignerRejected, SignerError } from "../errors.ts";
import { failure, orUnknownChain, refusal } from "./failures.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import type { Link } from "./link.ts";

/** What a wallet does when a signature is for another chain than the one it is on. */
export type OnWrongChain = "switch" | "fail";

export interface Chain {
  /**
   * Has the wallet on the chain a signature is for, then asks for the
   * signature. One at a time: two signatures for two chains would otherwise
   * cross, the second moving the wallet before the first was asked.
   *
   * One that had its turn for a minute holds no other one back, and goes on waiting: its user may
   * have put the phone away, or closed a window that does not say so. One for another chain then
   * fails: the wallet stays where it is until the prompt it shows is answered.
   */
  readonly on: <A, E>(
    chainId: number,
    sign: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | SignerRejected | SignerError>;
}

/**
 * How long a signature with no answer keeps the next one waiting. A wallet that shows one prompt at
 * a time, as a Safe does in `safe/app/provider.ts`, may count a minute itself: the next one gets
 * there once that one is over, and not at the same moment.
 */
const HELD = "61 seconds";

/** What a wallet has not answered: to sign on a chain, or to go to one. */
type Open =
  | { readonly _tag: "Sign"; readonly chainId: number }
  | { readonly _tag: "Switch"; readonly chainId: number };

/** What the signers of one wallet share: whose turn it is, and what the wallet has not answered. */
interface Desk {
  readonly one: Semaphore.Semaphore;
  readonly open: Set<Open>;
}

/**
 * The wallet shows its prompts one after the other, whichever signer asked: a program may make one
 * for each click.
 */
const desks = new WeakMap<Eip1193.Provider, Desk>();

const deskOf = (provider: Eip1193.Provider): Desk => {
  const known = desks.get(provider);
  if (known !== undefined) return known;
  const desk: Desk = { one: Semaphore.makeUnsafe(1), open: new Set() };
  desks.set(provider, desk);
  return desk;
};

const mismatch = (message: string) =>
  new SignerError({ reason: { _tag: "ChainMismatch" }, message });

const isAsking = (message: string) =>
  new SignerError({
    reason: { _tag: "RequestPending" },
    message: `The wallet still asks its user to ${message}. Answer the request that waits in the wallet, or close it`,
  });

/** Is given the chain the wallet is on, each time the wallet answers. */
export type Told = (chainId: number) => Effect.Effect<void>;

export const make = (
  provider: Eip1193.Provider,
  wallet: Link,
  onWrongChain: OnWrongChain,
  told: Told = () => Effect.void,
): Effect.Effect<Chain> =>
  Effect.sync(() => {
    const { one, open } = deskOf(provider);
    // Asked each time: a user changes chain in the wallet, and not every wallet says so.
    const current = wallet(Wallet.chainId()).pipe(
      Effect.mapError(failure("say which chain it is on")),
      Effect.tap(told),
    );

    const switchTo = (chainId: number) =>
      wallet(Wallet.switchEthereumChain({ chainId })).pipe(
        orUnknownChain((cause) =>
          Effect.fail(
            new SignerError({
              reason: { _tag: "UnknownChain" },
              // not done here: MetaMask can fail to sign right after a chain was added
              message: `The wallet does not know chain ${chainId}: Connection.switchChain(chain) offers to add it`,
              cause,
            }),
          ),
        ),
        Effect.mapError((error) =>
          error._tag === "SignerError"
            ? error
            : refusal(`switch to chain ${chainId}`, chainId)(error),
        ),
      );

    /** Asks the wallet, and notes it as open until the wallet answers, whoever waits for it. */
    const asking = <A, E>(what: Open, request: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.uninterruptibleMask((restore) => {
        open.add(what);
        const answered = Effect.ensuring(
          Effect.exit(request),
          Effect.sync(() => open.delete(what)),
        );
        return Effect.flatMap(Effect.forkDetach(answered, { startImmediately: true }), (fiber) =>
          restore(Effect.flatten(Fiber.join(fiber))),
        );
      });

    /** The chain the wallet is on, once it has left `before` or was asked `times` more. */
    const leaving = (before: number, times: number): Effect.Effect<number, SignerError> =>
      Effect.flatMap(current, (on) =>
        on !== before || times === 0
          ? Effect.succeed(on)
          : Effect.andThen(Effect.sleep("100 millis"), leaving(before, times - 1)),
      );

    /**
     * Has the wallet on a chain. Once `isLate`, it is another one's turn, and the wallet stays
     * where it is.
     */
    const reach = Effect.fnUntraced(function* (chainId: number, isLate: () => boolean) {
      const before = yield* current;
      if (isLate()) return;
      // one for the chain the wallet is on moves it nowhere: it went there, and did not say so
      const elsewhere = [...open].find(
        (what) => what._tag === "Switch" && what.chainId !== chainId && what.chainId !== before,
      );
      if (elsewhere !== undefined) {
        return yield* isAsking(
          `go to chain ${elsewhere.chainId}, and this is for chain ${chainId}: once it is there, it may sign this one there`,
        );
      }
      if (before === chainId) return;
      if (onWrongChain === "fail") {
        return yield* mismatch(
          `The wallet is on chain ${before}, and what it is asked to sign is for chain ${chainId}`,
        );
      }
      if ([...open].some((what) => what._tag === "Sign" && what.chainId === before)) {
        return yield* isAsking(
          `sign for chain ${before}, and this is for chain ${chainId}: once the wallet is moved, it may sign the first one there`,
        );
      }
      yield* asking({ _tag: "Switch", chainId }, switchTo(chainId));
      if (isLate()) return;
      // A wallet can answer before it has switched, or without switching.
      const after = yield* leaving(before, 20);
      if (after !== chainId) {
        return yield* mismatch(
          `The wallet said it switched to chain ${chainId}, and it is on chain ${after}`,
        );
      }
    });

    /**
     * Runs an effect when it is its turn. The turn is a scope of its own, which has the permit: it
     * is closed when the effect ends, or after a minute, and the effect then goes on without it.
     */
    const turn = <A, E>(use: (isLate: () => boolean) => Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.acquireUseRelease(
        Scope.make(),
        (scope) => {
          let late = false;
          const end = Effect.suspend(() => {
            late = true;
            return Scope.close(scope, Exit.void);
          });
          const timer = Effect.sleep(HELD).pipe(
            Effect.andThen(Effect.uninterruptible(end)),
            Effect.andThen(Effect.never),
          );
          return Scope.provide(one.takeScoped(1), scope).pipe(
            Effect.andThen(
              Effect.raceFirst(
                use(() => late),
                timer,
              ),
            ),
          );
        },
        Scope.close,
      );

    return {
      on: <A, E>(chainId: number, sign: Effect.Effect<A, E>) => {
        /** Its answer, or none when it was late before it signed. */
        const attempt = turn((isLate) =>
          Effect.flatMap(reach(chainId, isLate), () =>
            isLate() ? Effect.succeedNone : Effect.asSome(asking({ _tag: "Sign", chainId }, sign)),
          ),
        );
        const signed: Effect.Effect<A, E | SignerRejected | SignerError> = Effect.flatMap(
          attempt,
          Option.match({ onNone: () => signed, onSome: Effect.succeed }),
        );
        return signed;
      },
    };
  });
