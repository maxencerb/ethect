/**
 * What the wallet can do for an account on a chain (EIP-5792).
 *
 * ```text
 * wallet_getCapabilities(account, [chainId])   once per account and chain, for the session
 *   every chain of the answer is kept           not only the one asked: some wallets answer for all
 *   what is under chain 0x0 holds on every chain: it is merged into each
 *   a second ask while one is out               waits for that one
 *   no answer within capabilitiesTimeout (3 s by default)
 *                                               no capability, not kept. The ask goes on in the
 *                                               signer's scope: its answer is kept for the next one
 *   4100, 4900, 4901                            SignerError Unauthorized, Disconnected
 *   the method is missing                       a wallet with no capability: kept
 *   any other failure                           no capability, not kept, logged at the Debug level
 * accountsChanged                               everything kept is forgotten. The chain is in the
 *                                               key: chainChanged forgets nothing
 * ```
 */
import { Cache, Duration, Effect, Exit, Fiber, Option, Record, type Scope } from "effect";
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
): Readonly<Record<number, Capabilities>> => {
  const { 0: everywhere, ...chains } = { [asked]: {}, ...answer };
  return Record.map(chains, (capabilities) => capabilitiesOf({ ...everywhere, ...capabilities }));
};

/**
 * What fails `capabilities`: a wallet the app may not ask (4100), or one that is gone (4900,
 * 4901). Any other failure says nothing of what the wallet can do.
 */
const isOut = (error: SignerError) =>
  error.reason._tag === "Unauthorized" || error.reason._tag === "Disconnected";

/** An account on a chain, and how many times the wallet had changed account by then. */
type Key = readonly [era: number, account: Address.Address, chainId: number];

export const make = (
  provider: Eip1193.Provider,
  wallet: Link,
  patience: Duration.Input,
): Effect.Effect<Sender["Service"]["capabilities"], never, Scope.Scope> =>
  Effect.gen(function* () {
    // The signer's own: an ask outlives whoever is no longer waiting for it.
    const scope = yield* Effect.scope;
    // In the key, so that an answer on its way when the accounts change is one nobody reads.
    let era = 0;
    const listening = yield* listen(provider, {
      accountsChanged: () => {
        era += 1;
      },
    });

    /** What the wallet says for a chain. Every other chain of its answer is kept too. */
    const ask = ([era, account, chainId]: Key): Effect.Effect<Capabilities, SignerError> =>
      wallet(Wallet.getCapabilities(account, [chainId])).pipe(
        // a wallet without EIP-5792 has no capability
        Effect.catchIf(unserved, () => Effect.succeed({})),
        Effect.mapError(failure(`say what it can do on chain ${chainId}`)),
        Effect.flatMap((answer) => {
          const { [chainId]: asked, ...others } = byChainOf(answer, chainId);
          return Effect.as(
            Effect.forEach(
              listening ? Object.entries(others) : [],
              ([chain, capabilities]) =>
                Cache.set(answers, [era, account, Number(chain)], capabilities),
              { discard: true },
            ),
            asked!,
          );
        }),
        Effect.tapError((error) =>
          isOut(error)
            ? Effect.void
            : Effect.logDebug(
                `${error.message}. Planned with no capability`,
                ...(error.cause === undefined ? [] : [error.cause]),
              ),
        ),
      );
    const answers: Cache.Cache<Key, Capabilities, SignerError> = yield* Cache.makeWith(ask, {
      capacity: 1000,
      timeToLive: (exit) => (listening && Exit.isSuccess(exit) ? Duration.infinity : 0),
    });

    return (account, chainId) =>
      Effect.suspend(() =>
        Effect.forkIn(Cache.get(answers, [era, account, chainId]), scope, {
          startImmediately: true,
        }),
      ).pipe(
        Effect.flatMap((asking) => Effect.timeoutOption(Fiber.await(asking), patience)),
        Effect.flatMap(
          Option.match({
            // interrupted, the signer is gone: nobody can say, as when it does not answer in time
            onSome: (exit) => (Exit.hasInterrupts(exit) ? Effect.succeed(none) : exit),
            onNone: () =>
              Effect.as(
                Effect.logDebug(
                  `The wallet did not say in time what it can do on chain ${chainId}. Planned with no capability: the ask goes on, and its answer is kept`,
                ),
                none,
              ),
          }),
        ),
        Effect.catchIf(
          (error) => !isOut(error),
          () => Effect.succeed(none),
        ),
      );
  });
