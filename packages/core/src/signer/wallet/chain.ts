/**
 * The chain the wallet is on, and how it is brought to the chain a signature
 * is for.
 *
 * ```text
 * eth_chainId                          once: the answer is kept, and `chainChanged` updates it
 * the chain a signature is for is another one:
 *   "switch"  wallet_switchEthereumChain. The wallet then has to be there: it said so with
 *             `chainChanged`, or it is asked eth_chainId again
 *   "fail"    SignerError "ChainMismatch"
 * ```
 */
import { Effect, Option, Schema, type Scope, Semaphore } from "effect";
import * as Quantity from "../../primitives/Quantity.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { type Rejected, SignerError } from "../errors.ts";
import { failure, refusal } from "./failures.ts";
import { type Link, listen } from "./link.ts";

/** What a wallet does when a signature is for another chain than the one it is on. */
export type OnWrongChain = "switch" | "fail";

export interface Chain {
  /**
   * Has the wallet on the chain a signature is for, then asks for the
   * signature. One at a time: two signatures for two chains would otherwise
   * cross, the second moving the wallet before the first was asked.
   */
  readonly on: <A, E>(
    chainId: number,
    sign: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | Rejected | SignerError>;
}

const decodeChain = Schema.decodeUnknownOption(Quantity.numberSchema);

const mismatch = (message: string) => new SignerError({ reason: "ChainMismatch", message });

export const make = (
  provider: Eip1193.Provider,
  wallet: Link,
  onWrongChain: OnWrongChain,
): Effect.Effect<Chain, never, Scope.Scope> =>
  Effect.gen(function* () {
    /** The chain the wallet last said it is on. Not known before it is asked. */
    let known: number | undefined;
    /** How many times the wallet said it changed chain. */
    let changes = 0;
    const listening = yield* listen(provider, {
      chainChanged: (payload) => {
        changes += 1;
        // an id that cannot be read is no id: the wallet is asked again
        known = Option.getOrUndefined(decodeChain(payload));
      },
    });

    const asked = wallet(Wallet.chainId()).pipe(
      Effect.mapError(failure("say which chain it is on")),
    );
    const current = Effect.suspend(() => {
      if (known !== undefined) return Effect.succeed(known);
      const before = changes;
      return Effect.map(asked, (id) => {
        if (!listening) return id;
        // The wallet changed chain while it was asked: what it said then is the later of the two.
        if (changes === before) known = id;
        return known ?? id;
      });
    });

    const switchTo = (chainId: number) =>
      wallet(Wallet.switchEthereumChain({ chainId })).pipe(
        Effect.catchReason("RpcError", "UnrecognizedChain", (_, cause) =>
          Effect.fail(
            new SignerError({
              reason: "UnknownChain",
              message: `The wallet does not know chain ${chainId}: add it to the wallet first`,
              cause,
            }),
          ),
        ),
        Effect.mapError((error) =>
          error._tag === "SignerError" ? error : refusal(`switch to chain ${chainId}`)(error),
        ),
      );

    const reach = (chainId: number) =>
      Effect.gen(function* () {
        const before = yield* current;
        if (before === chainId) return;
        if (onWrongChain === "fail") {
          return yield* mismatch(
            `The wallet is on chain ${before}, and what it is asked to sign is for chain ${chainId}`,
          );
        }
        yield* switchTo(chainId);
        // The wallet says where it is with `chainChanged`. One that has not is asked: a wallet
        // can answer before it has switched, or without switching.
        if (known === chainId) return;
        known = undefined;
        const after = yield* current;
        if (after !== chainId) {
          return yield* mismatch(
            `The wallet said it switched to chain ${chainId}, and it is on chain ${after}`,
          );
        }
      });

    const one = yield* Semaphore.make(1);
    return {
      on: (chainId, sign) => Effect.andThen(reach(chainId), sign).pipe(Semaphore.withPermit(one)),
    };
  });
