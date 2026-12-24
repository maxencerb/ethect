/**
 * How the wallet is brought to the chain a signature is for.
 *
 * ```text
 * eth_chainId                          before every signature: nothing the wallet said is kept
 * the chain a signature is for is another one:
 *   "switch"  wallet_switchEthereumChain, then eth_chainId again: the wallet has to be there
 *   "fail"    SignerError "ChainMismatch"
 * ```
 *
 * One signature at a time: the next one waits until the one before is answered, or has had its minute.
 *
 * A signer that follows a connection gives it each of these answers.
 */
import { Effect, Semaphore } from "effect";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { type SignerRejected, SignerError } from "../errors.ts";
import { failure, orUnknownChain, refusal } from "./failures.ts";
import type { Link } from "./link.ts";

/** What a wallet does when a signature is for another chain than the one it is on. */
export type OnWrongChain = "switch" | "fail";

export interface Chain {
  /**
   * Has the wallet on the chain a signature is for, then asks for the
   * signature. One at a time: two signatures for two chains would otherwise
   * cross, the second moving the wallet before the first was asked.
   *
   * One that was asked for more than a minute ago holds no other one back, and goes on waiting: its
   * user may have put the phone away, or closed a window that does not say so.
   */
  readonly on: <A, E>(
    chainId: number,
    sign: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | SignerRejected | SignerError>;
}

/**
 * How long a signature with no answer keeps the next one waiting. A wallet that shows one prompt at a
 * time, as a Safe does in `safe/app/provider.ts`, may count a minute itself: the next one gets there
 * once that one is over, and not at the same moment.
 */
const HELD = "61 seconds";

const mismatch = (message: string) => new SignerError({ reason: "ChainMismatch", message });

/** Is given the chain the wallet is on, each time the wallet answers. */
export type Told = (chainId: number) => Effect.Effect<void>;

export const make = (
  wallet: Link,
  onWrongChain: OnWrongChain,
  told: Told = () => Effect.void,
): Effect.Effect<Chain> =>
  Effect.gen(function* () {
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
              reason: "UnknownChain",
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

    const reach = Effect.fnUntraced(function* (chainId: number) {
      const before = yield* current;
      if (before === chainId) return;
      if (onWrongChain === "fail") {
        return yield* mismatch(
          `The wallet is on chain ${before}, and what it is asked to sign is for chain ${chainId}`,
        );
      }
      yield* switchTo(chainId);
      // a wallet can answer before it has switched, or without switching
      const after = yield* current;
      if (after !== chainId) {
        return yield* mismatch(
          `The wallet said it switched to chain ${chainId}, and it is on chain ${after}`,
        );
      }
    });

    const one = yield* Semaphore.make(1);
    return {
      on: (chainId, sign) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            yield* restore(one.take(1));
            let held = true;
            const free = Effect.suspend(() => {
              if (!held) return Effect.void;
              held = false;
              return one.release(1);
            });
            const late = Effect.sleep(HELD).pipe(
              Effect.andThen(free),
              Effect.andThen(Effect.never),
            );
            const signed = Effect.andThen(reach(chainId), Effect.raceFirst(sign, late));
            return yield* Effect.ensuring(restore(signed), free);
          }),
        ),
    };
  });
