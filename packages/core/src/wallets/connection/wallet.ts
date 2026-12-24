/**
 * What a connection asks of a wallet.
 *
 * ```text
 * eth_requestAccounts, or eth_accounts   the accounts: with a prompt, or without one
 * eth_chainId                            the chain the wallet is on, asked of the same provider
 *
 * wallet_switchEthereumChain
 *   4902, and a `Chain` was given        wallet_addEthereumChain from it, then the switch again
 *   4902, and only an id                 SignerError "UnknownChain"
 *   -32600                               as 4902: what Rainbow answers
 *   4001                                 SignerRejected
 * eth_chainId                            where the wallet is after the switch
 * ```
 */
import { Array as Arr, type Duration, Effect } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Method from "../../rpc/Method.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { SignerRejected, SignerError } from "../../signer/errors.ts";
import { failure, orUnknownChain, refusal } from "../../signer/wallet/failures.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { layer as eip1193 } from "../../transport/provider.ts";
import type { Transport } from "../../transport/service.ts";
import type { Wallet as Listed } from "../service.ts";
import type { Connected } from "./state.ts";

/** Sends requests to a wallet: over a transport made for them, and gone with the answer. */
export const over =
  (provider: Eip1193.Provider) =>
  <A, E>(requests: Effect.Effect<A, E, Transport>): Effect.Effect<A, E> =>
    Effect.provide(requests, eip1193(provider));

const chainId = Effect.mapError(Wallet.chainId(), failure("say which chain it is on"));

/** `chainId`, given up after `patience`: nobody is prompted for it. */
export const soonChainId = (patience: Duration.Input) =>
  Effect.timeoutOrElse(chainId, {
    duration: patience,
    orElse: () =>
      Effect.fail(
        new SignerError({
          reason: "Unknown",
          message: "The wallet did not say in time which chain it is on",
        }),
      ),
  });

/** The request that asks a wallet for its accounts, with a prompt or without one. */
export type Asks = Effect.Effect<ReadonlyArray<Address.Address>, Method.Error, Transport>;

/** What a wallet of the list says of itself, and the provider it says it with. */
export interface Answer {
  readonly provider: Eip1193.Provider;
  readonly connected: Connected;
}

/**
 * A wallet's accounts and its chain, asked of the provider it gave: what a connection to it is
 * made of. The chain is waited for as long as `patience` says, or for as long as it takes.
 */
export const answer = (
  wallet: Listed,
  provider: Eip1193.Provider,
  accounts: Asks,
  patience?: Duration.Input,
): Effect.Effect<Answer, SignerRejected | SignerError> =>
  Effect.gen(function* () {
    const given = yield* Effect.mapError(accounts, refusal("connect"));
    if (!Arr.isReadonlyArrayNonEmpty(given)) {
      return yield* new SignerError({
        reason: "Unauthorized",
        message: "The wallet gave no account",
      });
    }
    const connected: Connected = {
      status: "connected",
      wallet: wallet.id,
      accounts: given,
      chainId: yield* patience === undefined ? chainId : soonChainId(patience),
      ...(wallet.host && { host: true }),
    };
    return { provider, connected };
  }).pipe(over(provider));

/**
 * A chain as a wallet is offered it (EIP-3085): its public URLs, and never the transport the
 * program reaches it with, whose URL may hold a key.
 */
const offered = (chain: Chain.Any) => ({
  chainId: chain.id,
  chainName: chain.name,
  nativeCurrency: chain.nativeCurrency,
  rpcUrls: chain.rpc.http,
  ...(chain.explorers === undefined || chain.explorers.length === 0
    ? {}
    : { blockExplorerUrls: chain.explorers.map((explorer) => explorer.url) }),
});

/** Offers a chain to the wallet. Rainbow says -32003 when the user refuses it, and not 4001. */
const add = (chain: Chain.Any) =>
  Effect.catchReason(
    Wallet.addEthereumChain(offered(chain)),
    "RpcError",
    "TransactionRejected",
    () => new SignerRejected({ message: `The user refused to add chain ${chain.id}` }),
  );

/**
 * Asks the wallet to change chain, and gives the chain it is on afterwards. A
 * wallet that does not know the chain is offered it, when a `Chain` says what
 * it is.
 */
export const switchTo = (
  chain: number | Chain.Any,
): Effect.Effect<number, SignerRejected | SignerError, Transport> => {
  const id = typeof chain === "number" ? chain : chain.id;
  const change = Wallet.switchEthereumChain({ chainId: id });
  const known = change.pipe(
    orUnknownChain((cause) =>
      Effect.fail(
        new SignerError({
          reason: "UnknownChain",
          message:
            typeof chain === "number"
              ? `The wallet does not know chain ${id}: give the chain itself, and it is offered to the wallet`
              : `The wallet does not know chain ${id}, after it was offered${cause.message === "" ? "" : `: "${cause.message}"`}`,
          cause,
        }),
      ),
    ),
  );
  const added =
    typeof chain === "number"
      ? known
      : change.pipe(orUnknownChain(() => Effect.andThen(add(chain), known)));
  return added.pipe(
    Effect.mapError((error) =>
      error._tag === "SignerError" || error._tag === "SignerRejected"
        ? error
        : refusal(`switch to chain ${id}`)(error),
    ),
    Effect.andThen(chainId),
  );
};
