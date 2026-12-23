/**
 * What a connection asks of a wallet.
 *
 * ```text
 * eth_requestAccounts, or eth_accounts   the accounts: with a prompt, or without one
 * eth_chainId                            the chain the wallet is on
 *
 * wallet_switchEthereumChain
 *   4902, and a `Chain` was given        wallet_addEthereumChain from it, then the switch again
 *   4902, and only an id                 SignerError "UnknownChain"
 *   4001                                 SignerRejected
 * eth_chainId                            where the wallet is after the switch
 * ```
 */
import { Array as Arr, Effect } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Method from "../../rpc/Method.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { type SignerRejected, SignerError } from "../../signer/errors.ts";
import { failure, refusal } from "../../signer/wallet/failures.ts";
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

/**
 * A wallet's accounts and its chain: what a connection to it is made of.
 * `accounts` is the request that asks for them, with a prompt or without one.
 */
export const connection: (
  wallet: string,
  accounts: Effect.Effect<ReadonlyArray<Address.Address>, Method.Error, Transport>,
) => Effect.Effect<Connected, SignerRejected | SignerError, Transport> = Effect.fnUntraced(
  function* (wallet, accounts) {
    const given = yield* Effect.mapError(accounts, refusal("connect"));
    if (!Arr.isReadonlyArrayNonEmpty(given)) {
      return yield* new SignerError({
        reason: "Unauthorized",
        message: "The wallet gave no account",
      });
    }
    return { status: "connected", wallet, accounts: given, chainId: yield* chainId };
  },
);

/** What a wallet of the list says of itself, and the provider it says it with. */
export interface Answer {
  readonly provider: Eip1193.Provider;
  readonly connected: Connected;
}

/** Takes the provider of a wallet of the list, and asks it for a connection. */
export const answer = (
  wallet: Listed,
  accounts: Effect.Effect<ReadonlyArray<Address.Address>, Method.Error, Transport>,
): Effect.Effect<Answer, SignerRejected | SignerError> =>
  Effect.flatMap(wallet.provider, (provider) =>
    Effect.map(over(provider)(connection(wallet.id, accounts)), (connected) => ({
      provider,
      connected,
    })),
  );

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
  const known = Effect.catchReason(change, "RpcError", "UnrecognizedChain", (_, cause) =>
    Effect.fail(
      new SignerError({
        reason: "UnknownChain",
        message:
          typeof chain === "number"
            ? `The wallet does not know chain ${id}: give the chain itself, and it is offered to the wallet`
            : `The wallet does not know chain ${id}, after it was offered`,
        cause,
      }),
    ),
  );
  const added =
    typeof chain === "number"
      ? known
      : Effect.catchReason(change, "RpcError", "UnrecognizedChain", () =>
          Effect.andThen(Wallet.addEthereumChain(offered(chain)), known),
        );
  return added.pipe(
    Effect.mapError((error) =>
      error._tag === "SignerError" ? error : refusal(`switch to chain ${id}`)(error),
    ),
    Effect.andThen(chainId),
  );
};
