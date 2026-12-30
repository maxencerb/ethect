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
 *   SignerError RequestPending, at once, and no prompt: its user may agree to go first, and sign it there
 *
 * `Connection.switchChain`, which takes its turn as a signature does, and prompts from there
 *   the wallet shows either prompt for another chain
 *     SignerError RequestPending, at once, and no switch. Unless what waits is a signature, and the
 *     wallet is on the chain asked for already
 * ```
 *
 * A request is there until the wallet answers it. One that the program gave up is too, and whatever
 * else talks to the same provider asked. A wallet can lose one and never answer. So one that was
 * given up is over as well once its user is seen to have been in the wallet since:
 *
 * ```text
 * accountsChanged                        it is over
 * chainChanged, or any eth_chainId       it is over when the wallet is on a chain that it was neither
 *                                        asked on nor goes to: nothing here moves it there meanwhile
 * ```
 *
 * One from before the page was loaded again is there and not known here: the wallets keep it, and it
 * can be moved.
 *
 * A provider that `namesChain` holds nothing back: a prompt of its wallet stays on its own chain.
 *
 * A signer that follows a connection gives it each of these answers. What a program waits for is
 * noted in `waiting.ts` too, for the page to say it: nothing here reads that.
 */
import { Deferred, Effect, Exit, Fiber, Option, Scope, Semaphore } from "effect";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { type SignerRejected, SignerError } from "../errors.ts";
import { failure, orUnknownChain, refusal } from "./failures.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { type Link, listen } from "./link.ts";
import { noted } from "./waiting.ts";

/** What a wallet does when a signature is for another chain than the one it is on. */
export type OnWrongChain = "switch" | "fail";

export interface Chain {
  /**
   * Has the wallet on the chain a signature is for, then asks for the
   * signature: of a payment, or of typed data. One at a time: two signatures for two chains would
   * otherwise cross, the second moving the wallet before the first was asked.
   *
   * One that had its turn for a minute holds no other one back, and goes on waiting: its user may
   * have put the phone away, or closed a window that does not say so. One for another chain then
   * fails: the wallet stays where it is until the prompt it shows is answered.
   */
  readonly on: <A, E>(
    chainId: number,
    what: "Send" | "Sign",
    sign: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | SignerRejected | SignerError>;
  /**
   * Has the wallet leave the chain it is known to be on, `before`, by what `move` asks it, and gives
   * the chain it is on afterwards. It is asked nothing while it shows a prompt for another chain:
   * each request of `move` goes through `prompting`, which sees to that and notes it as open.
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

/** What a wallet has not answered: to sign on `to`, or to go there. It was on `from`. */
interface Open {
  readonly _tag: "Sign" | "Switch";
  readonly from: number;
  readonly to: number;
  /** Whoever asked for it does not wait for the answer any more. */
  givenUp?: true;
}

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
    message: `The wallet still asks its user to ${message}. Answer the request that waits in the wallet, or close it. If the wallet shows none, load the page again`,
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
    const seen = wallet(Wallet.chainId()).pipe(
      Effect.mapError(failure("say which chain it is on")),
      Effect.tap((on) =>
        Effect.sync(() => {
          for (const what of open) {
            if (what.givenUp && on !== what.from && on !== what.to) open.delete(what);
          }
        }),
      ),
    );
    const current = Effect.tap(seen, told);

    /** Why the wallet may not be asked something for a chain, or to go there. */
    const pending = (tag: Open["_tag"], chainId: number, on?: number): SignerError | undefined => {
      const what = [...open].find(
        (what) => what._tag === tag && what.to !== chainId && (on === undefined || what.to === on),
      );
      if (what === undefined || provider.namesChain) return undefined;
      return isAsking(
        tag === "Sign"
          ? `sign for chain ${what.to}, and this is for chain ${chainId}: once the wallet is moved, it may sign the first one there`
          : `go to chain ${what.to}, and this is for chain ${chainId}: once it is there, it may sign this one there`,
      );
    };
    const orFail = (why: SignerError | undefined) =>
      why === undefined ? Effect.void : Effect.fail(why);
    /** Fails while the wallet asks its user to go to another chain. */
    const staying = (chainId: number) => Effect.suspend(() => orFail(pending("Switch", chainId)));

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

    /** Whoever asked is gone. What says that the user was in the wallet since is listened to. */
    const watching = (what: Open, answered: Fiber.Fiber<unknown>) =>
      Effect.gen(function* () {
        what.givenUp = true;
        const over = yield* Deferred.make<void>();
        const run = Effect.runForkWith(yield* Effect.context<never>());
        const ended = Effect.suspend(() =>
          open.has(what) ? Effect.void : Deferred.succeed(over, undefined),
        );
        yield* listen(provider, {
          accountsChanged: () => {
            open.delete(what);
            run(ended);
          },
          // The event may be late, and name a chain that the wallet left: it is asked.
          chainChanged: () => void run(Effect.andThen(Effect.ignore(seen), ended)),
        });
        yield* Effect.raceFirst(Fiber.await(answered), Deferred.await(over));
      }).pipe(Effect.scoped, Effect.forkDetach({ startImmediately: true }));

    /** Asks the wallet, and notes it as open until the wallet answers, whoever waits for it. */
    const asking = <A, E, R>(what: Open, request: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.uninterruptibleMask((restore) => {
        open.add(what);
        const answered = Effect.ensuring(
          Effect.exit(request),
          Effect.sync(() => open.delete(what)),
        );
        return Effect.flatMap(Effect.forkDetach(answered, { startImmediately: true }), (fiber) =>
          Effect.onInterrupt(restore(Effect.flatten(Fiber.join(fiber))), () =>
            watching(what, fiber),
          ),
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

    /**
     * Has the wallet on a chain. Once `isLate`, it is another one's turn, and the wallet stays
     * where it is.
     */
    const reach = Effect.fnUntraced(function* (chainId: number, isLate: () => boolean) {
      const before = yield* current;
      if (isLate()) return;
      yield* staying(chainId);
      if (before === chainId) return;
      if (onWrongChain === "fail") {
        return yield* mismatch(
          `The wallet is on chain ${before}, and what it is asked to sign is for chain ${chainId}`,
        );
      }
      yield* orFail(pending("Sign", chainId, before));
      yield* asking({ _tag: "Switch", from: before, to: chainId }, switchTo(chainId)).pipe(
        noted(provider, "Switch"),
      );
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
      on: <A, E>(chainId: number, what: "Send" | "Sign", sign: Effect.Effect<A, E>) => {
        // Asked where the wallet is only when it matters: a request that was lost may be over.
        const atOnce = Effect.catch(staying(chainId), () =>
          Effect.andThen(current, staying(chainId)),
        );
        /** Its answer, or none when it was late before it signed. */
        const attempt = Effect.andThen(
          atOnce,
          turn((isLate) =>
            Effect.flatMap(reach(chainId, isLate), () =>
              isLate()
                ? Effect.succeedNone
                : Effect.andThen(
                    staying(chainId),
                    asking({ _tag: "Sign", from: chainId, to: chainId }, sign).pipe(
                      noted(provider, what),
                      Effect.asSome,
                    ),
                  ),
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
        const why = () => pending("Switch", chainId) ?? pending("Sign", chainId);
        const prompting: Prompting = (request) =>
          Effect.suspend(() =>
            Effect.andThen(
              orFail(why()),
              asking({ _tag: "Switch", from: before, to: chainId }, request).pipe(
                noted(provider, "Switch"),
              ),
            ),
          );
        const go = Effect.andThen(move(prompting), arriving(chainId, before));
        const next = Effect.suspend(() =>
          // Under a signature that the wallet may be moved under, there is no turn to wait for.
          [...open].some((what) => what._tag === "Sign") ? go : turn(() => go),
        );
        return Effect.suspend(() =>
          why() === undefined
            ? next
            : Effect.flatMap(current, (on) =>
                on === chainId && pending("Switch", chainId) === undefined
                  ? Effect.succeed(on)
                  : Effect.andThen(orFail(why()), next),
              ),
        );
      },
    };
  });
