/**
 * How the wallet is brought to a chain: the one a signature is for, or the one the app asks for with
 * `Connection.switchChain`.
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
 *
 * `Connection.switchChain`               takes its turn as a signature does, and prompts from there
 *   the wallet shows a prompt for another chain
 *     SignerError RequestPending, at once, and no switch
 *   it asks to switch, and a signature comes
 *     for the same chain                 waits for its turn, and finds the wallet there
 *     for another one                    SignerError RequestPending, at once: the user is leaving
 * ```
 *
 * A request is there until the wallet answers it. One that the program gave up is too, and whatever
 * else talks to the same provider asked. One from before the page was loaded again is there and not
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
  /**
   * Has the wallet leave the chain it is known to be on, `before`, by what `move` asks it, and gives
   * the chain it is on afterwards. It is asked nothing while it shows a prompt for another chain: each request of `move` goes through
   * `prompting`, which sees to that and notes it as open.
   */
  readonly moved: <E>(
    chainId: number,
    before: number,
    move: (prompting: Prompting) => Effect.Effect<unknown, E>,
  ) => Effect.Effect<number, E | SignerError>;
}

/** Asks the wallet something that takes it to another chain. */
export type Prompting = <A, E, R>(
  request: Effect.Effect<A, E, R>,
) => Effect.Effect<A, E | SignerError, R>;

/**
 * How long a signature with no answer keeps the next one waiting. A wallet that shows one prompt at
 * a time, as a Safe does in `safe/app/provider.ts`, may count a minute itself: the next one gets
 * there once that one is over, and not at the same moment.
 */
const HELD = "61 seconds";

/** What a wallet has not answered: to sign on a chain, or to go to one. */
type Open =
  | { readonly _tag: "Sign"; readonly chainId: number }
  | {
      readonly _tag: "Switch";
      readonly chainId: number;
      /** The app asked for it, and no signature follows it. */
      readonly byApp?: true;
    };

/**
 * What all that talks to one wallet shares, its signers and the connection: whose turn it is, and
 * what the wallet has not answered.
 */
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

const isSigning = (waits: number, chainId: number) =>
  isAsking(
    `sign for chain ${waits}, and this is for chain ${chainId}: once the wallet is moved, it may sign the first one there`,
  );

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
    const asking = <A, E, R>(what: Open, request: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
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

    /**
     * The chain the wallet is on after a switch to `chainId`: at once when it left `before`, or when
     * it was asked `times` more.
     */
    const arriving = (
      chainId: number,
      before: number,
      times = 20,
    ): Effect.Effect<number, SignerError> =>
      Effect.flatMap(current, (on) =>
        on === chainId || on !== before || times === 0
          ? Effect.succeed(on)
          : Effect.andThen(Effect.sleep("100 millis"), arriving(chainId, before, times - 1)),
      );

    /** Fails while the wallet, which is `on` a chain, asks its user to go to another than `chainId`. */
    const staying = (chainId: number, on: number): Effect.Effect<void, SignerError> => {
      // one for the chain the wallet is on moves it nowhere: it went there, and did not say so
      const elsewhere = [...open].find(
        (what) => what._tag === "Switch" && what.chainId !== chainId && what.chainId !== on,
      );
      return elsewhere === undefined
        ? Effect.void
        : isAsking(
            `go to chain ${elsewhere.chainId}, and this is for chain ${chainId}: once it is there, it may sign this one there`,
          );
    };

    /**
     * Has the wallet on a chain. Once `isLate`, it is another one's turn, and the wallet stays
     * where it is.
     */
    const reach = Effect.fnUntraced(function* (chainId: number, isLate: () => boolean) {
      const before = yield* current;
      if (isLate()) return;
      yield* staying(chainId, before);
      if (before === chainId) return;
      if (onWrongChain === "fail") {
        return yield* mismatch(
          `The wallet is on chain ${before}, and what it is asked to sign is for chain ${chainId}`,
        );
      }
      if ([...open].some((what) => what._tag === "Sign" && what.chainId === before)) {
        return yield* isSigning(before, chainId);
      }
      yield* asking({ _tag: "Switch", chainId }, switchTo(chainId));
      if (isLate()) return;
      // A wallet can answer before it has switched, or without switching.
      const after = yield* arriving(chainId, before);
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
        // The app has the wallet leave: one for another chain would wait only to bring it back.
        const leaving = Effect.suspend(() =>
          [...open].some((what) => what._tag === "Switch" && what.byApp)
            ? Effect.flatMap(current, (on) => staying(chainId, on))
            : Effect.void,
        );
        /** Its answer, or none when it was late before it signed. */
        const attempt = Effect.andThen(
          leaving,
          turn((isLate) =>
            Effect.flatMap(reach(chainId, isLate), () =>
              isLate()
                ? Effect.succeedNone
                : Effect.asSome(asking({ _tag: "Sign", chainId }, sign)),
            ),
          ),
        );
        const signed: Effect.Effect<A, E | SignerRejected | SignerError> = Effect.flatMap(
          attempt,
          Option.match({ onNone: () => signed, onSome: Effect.succeed }),
        );
        return signed;
      },
      moved: <E>(
        chainId: number,
        before: number,
        move: (prompting: Prompting) => Effect.Effect<unknown, E>,
      ) => {
        const signing = () => [...open].filter((what) => what._tag === "Sign");
        const still = Effect.suspend(() => {
          const other = signing().find((what) => what.chainId !== chainId);
          return other === undefined ? Effect.void : isSigning(other.chainId, chainId);
        });
        const prompting: Prompting = (request) =>
          Effect.andThen(still, asking({ _tag: "Switch", chainId, byApp: true }, request));
        const now = Effect.andThen(move(prompting), arriving(chainId, before));
        // Where every prompt is for that chain, the wallet may go there under them: no turn to wait for.
        return Effect.andThen(
          still,
          Effect.suspend(() => (signing().length > 0 ? now : turn(() => now))),
        );
      },
    };
  });
