/**
 * How the wallet is brought to the chain a signature is for.
 *
 * ```text
 * eth_chainId                          before every signature: nothing the wallet said is kept
 * the chain a signature is for is another one:
 *   "switch"  wallet_switchEthereumChain, then eth_chainId again: the wallet has to be there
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
 * ```
 *
 * A prompt is there until the wallet answers it. One that the program gave up is too. One from
 * before the page was loaded again is there and not known here: the wallets keep it, and it can be
 * moved.
 *
 * All that talks to one provider shares this: two signers of one wallet, and a button that moves it
 * with `Connection.switchChain`.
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
  /**
   * Has the wallet moved to a chain by what `move` asks it, and by nothing while it shows a prompt
   * for another chain. A signature on its way there is waited for, as one signature waits for
   * another.
   */
  readonly moved: <A, E>(
    chainId: number,
    move: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | SignerError>;
}

/** Whose turn it is with a wallet, and the prompts it has not answered. */
export interface Desk {
  readonly one: Semaphore.Semaphore;
  readonly shown: Set<{ readonly chainId: number }>;
}

const newDesk = (): Desk => ({ one: Semaphore.makeUnsafe(1), shown: new Set() });

const desks = new WeakMap<Eip1193.Provider, Desk>();

/** The one of a provider, whoever asks it something. */
export const deskOf = (provider: Eip1193.Provider): Desk => {
  const known = desks.get(provider) ?? newDesk();
  desks.set(provider, known);
  return known;
};

/**
 * How long a signature with no answer keeps the next one waiting. A wallet that shows one prompt at
 * a time, as a Safe does in `safe/app/provider.ts`, may count a minute itself: the next one gets
 * there once that one is over, and not at the same moment.
 */
const HELD = "61 seconds";

const open = (waits: number, wanted: number) =>
  new SignerError({
    reason: { _tag: "RequestPending" },
    message: `The wallet still asks its user to sign for chain ${waits}, and this is for chain ${wanted}: once the wallet is moved, it may sign the first one there. Answer the request that waits in the wallet, or close it`,
  });

const mismatch = (message: string) =>
  new SignerError({ reason: { _tag: "ChainMismatch" }, message });

/** Is given the chain the wallet is on, each time the wallet answers. */
export type Told = (chainId: number) => Effect.Effect<void>;

export const make = (
  wallet: Link,
  onWrongChain: OnWrongChain,
  told: Told = () => Effect.void,
  { one, shown }: Desk = newDesk(),
): Effect.Effect<Chain> =>
  Effect.sync(() => {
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
          error._tag === "SignerError" ? error : refusal(`switch to chain ${chainId}`)(error),
        ),
      );

    /** Asks the wallet, and notes that it shows a prompt until it answers, whoever waits for it. */
    const prompting = <A, E>(chainId: number, sign: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.uninterruptibleMask((restore) => {
        const prompt = { chainId };
        shown.add(prompt);
        const answered = Effect.ensuring(
          Effect.exit(sign),
          Effect.sync(() => shown.delete(prompt)),
        );
        return Effect.flatMap(Effect.forkDetach(answered, { startImmediately: true }), (fiber) =>
          restore(Effect.flatten(Fiber.join(fiber))),
        );
      });

    /**
     * Has the wallet on a chain. Once `isLate`, it is another one's turn, and the wallet stays
     * where it is.
     */
    const reach = Effect.fnUntraced(function* (chainId: number, isLate: () => boolean) {
      const before = yield* current;
      if (before === chainId || isLate()) return;
      if (onWrongChain === "fail") {
        return yield* mismatch(
          `The wallet is on chain ${before}, and what it is asked to sign is for chain ${chainId}`,
        );
      }
      if ([...shown].some((prompt) => prompt.chainId === before)) {
        return yield* open(before, chainId);
      }
      yield* switchTo(chainId);
      if (isLate()) return;
      // a wallet can answer before it has switched, or without switching
      const after = yield* current;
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
            isLate() ? Effect.succeedNone : Effect.asSome(prompting(chainId, sign)),
          ),
        );
        const signed: Effect.Effect<A, E | SignerRejected | SignerError> = Effect.flatMap(
          attempt,
          Option.match({ onNone: () => signed, onSome: Effect.succeed }),
        );
        return signed;
      },
      moved: <A, E>(chainId: number, move: Effect.Effect<A, E>) => {
        /** At once for a prompt that is there, and again when its turn comes. */
        const still = Effect.suspend(() => {
          const other = [...shown].find((prompt) => prompt.chainId !== chainId);
          return other === undefined ? Effect.void : Effect.fail(open(other.chainId, chainId));
        });
        const now = Effect.andThen(still, move);
        // Where every prompt is for that chain, the wallet may go there under them.
        return Effect.andThen(
          still,
          Effect.suspend(() => (shown.size > 0 ? now : turn(() => now))),
        );
      },
    };
  });
