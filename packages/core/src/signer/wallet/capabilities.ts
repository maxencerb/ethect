/**
 * What the wallet can do for an account on a chain (EIP-5792).
 *
 * ```text
 * wallet_getCapabilities(account, [chainId])   once per account and chain, for the session
 *   every chain of the answer is kept           not only the one asked: some wallets answer for all
 *   what is under chain 0x0 holds on every chain: it is merged into each
 *   a second ask while one is out               waits for that one
 *   no answer within capabilitiesRequestTimeout (3 s by default)
 *                                               no capability, not kept. The ask goes on in the
 *                                               signer's scope: its answer is kept for the next one
 *   4100, 4900, 4901                            SignerError Unauthorized, Disconnected
 *   the method is missing                       a wallet with no capability: kept
 *   any other failure                           no capability, not kept, logged at the Debug level
 * accountsChanged                               everything kept is forgotten. The chain is in the
 *                                               key: chainChanged forgets nothing
 * ```
 */
import { Deferred, Effect, Exit, Option, type Duration, type Scope } from "effect";
import { unserved } from "../../internal/unserved.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as WalletCapabilities from "../../rpc/shapes/wallet/WalletCapabilities.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import type { SignerError } from "../errors.ts";
import type { Capabilities, Sender } from "../service.ts";
import { failure } from "./failures.ts";
import { type Link, listen } from "./link.ts";

const statuses: ReadonlyArray<unknown> = ["supported", "ready"];

/** What a wallet says of several calls as one. Anything it does not say clearly is a no. */
const atomicOf = (all: WalletCapabilities.WalletCapabilities): Capabilities["atomic"] => {
  const status = all["atomic"]?.["status"];
  return statuses.includes(status) ? (status as Capabilities["atomic"]) : "unsupported";
};

const capabilitiesOf = (all: WalletCapabilities.WalletCapabilities): Capabilities => ({
  atomic: atomicOf(all),
  unattended: false,
  all,
});

/** No capability: one signature per call. */
const none: Capabilities = capabilitiesOf({});

/**
 * The capabilities of each chain of an answer, the one asked included when the answer leaves
 * it out: what is under chain 0 is merged into each.
 */
const byChainOf = (
  answer: WalletCapabilities.ByChain,
  asked: number,
): ReadonlyMap<number, Capabilities> => {
  const chains = new Set([asked, ...Object.keys(answer).map(Number)]);
  chains.delete(0);
  return new Map(
    [...chains].map((chain) => [chain, capabilitiesOf({ ...answer[0], ...answer[chain] })]),
  );
};

/**
 * What fails `capabilities`: a wallet the app may not ask (4100), or one that is gone (4900,
 * 4901). Any other failure says nothing of what the wallet can do.
 */
const isOut = (error: SignerError) =>
  error.reason._tag === "Unauthorized" || error.reason._tag === "Disconnected";

export const make = (
  provider: Eip1193.Provider,
  wallet: Link,
  patience: Duration.Input,
): Effect.Effect<Sender["Service"]["capabilities"], never, Scope.Scope> =>
  Effect.gen(function* () {
    // The signer's own: an ask outlives whoever is no longer waiting for it.
    const scope = yield* Effect.scope;
    /** The answers kept, by account and chain. */
    let kept = new Map<string, Capabilities>();
    /** The asks that are out, by account and chain. */
    let out = new Map<string, Deferred.Deferred<Capabilities, SignerError>>();
    // New maps, not emptied ones: an answer on its way then lands in a map nobody reads.
    const forget = () => {
      kept = new Map();
      out = new Map();
    };
    // The chain is in the key: what is kept for one chain holds while the wallet is on another.
    const listening = yield* listen(provider, { accountsChanged: forget });

    /** What the wallet says, as `capabilities` gives it. Every chain of its answer is kept. */
    const ask = (account: Address.Address, chainId: number, answers: Map<string, Capabilities>) =>
      wallet(Wallet.getCapabilities(account, [chainId])).pipe(
        // a wallet without EIP-5792 has no capability
        Effect.catchIf(unserved, () => Effect.succeed({})),
        Effect.map((answer) => {
          const byChain = byChainOf(answer, chainId);
          if (listening) {
            for (const [chain, capabilities] of byChain)
              answers.set(`${account}:${chain}`, capabilities);
          }
          return byChain.get(chainId)!;
        }),
        Effect.mapError(failure(`say what it can do on chain ${chainId}`)),
        Effect.catchIf(
          (error) => !isOut(error),
          (error) =>
            Effect.as(
              Effect.logDebug(
                `${error.message}. Planned with no capability`,
                ...(error.cause === undefined ? [] : [error.cause]),
              ),
              none,
            ),
        ),
      );

    /** The ask that is out for an account and chain, started when there is none. */
    const answerOf = (account: Address.Address, chainId: number, key: string) =>
      // Started and noted as one step: a caller interrupted in between leaves no ask that never ends.
      Effect.uninterruptible(
        Effect.suspend(() => {
          const asking = out.get(key);
          if (asking !== undefined) return Effect.succeed(asking);
          const answer = Deferred.makeUnsafe<Capabilities, SignerError>();
          const asks = out;
          asks.set(key, answer);
          const settle = (exit: Exit.Exit<Capabilities, SignerError>) =>
            Effect.suspend(() => {
              if (asks.get(key) === answer) asks.delete(key);
              // the signer is gone: nobody can say, as when it does not answer in time
              return Deferred.done(answer, Exit.hasInterrupts(exit) ? Exit.succeed(none) : exit);
            });
          return Effect.as(
            Effect.forkIn(
              Effect.interruptible(Effect.onExit(ask(account, chainId, kept), settle)),
              scope,
            ),
            answer,
          );
        }),
      );

    return (account, chainId) =>
      Effect.suspend(() => {
        const key = `${account}:${chainId}`;
        const known = kept.get(key);
        if (known !== undefined) return Effect.succeed(known);
        return answerOf(account, chainId, key).pipe(
          Effect.flatMap((answer) => Effect.timeoutOption(Deferred.await(answer), patience)),
          Effect.flatMap(
            Option.match({
              onSome: Effect.succeed,
              onNone: () =>
                Effect.as(
                  Effect.logDebug(
                    `The wallet did not say in time what it can do on chain ${chainId}. Planned with no capability: the ask goes on, and its answer is kept`,
                  ),
                  none,
                ),
            }),
          ),
        );
      });
  });
