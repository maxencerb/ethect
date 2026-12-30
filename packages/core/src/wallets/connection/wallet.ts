/**
 * What a connection asks of a wallet.
 *
 * ```text
 * eth_requestAccounts, or eth_accounts   the accounts: with a prompt, or without one
 * eth_chainId                            the chain the wallet is on, asked of the same provider
 * accountsChanged, before that answer    the accounts, in place of those it gave
 *
 * wallet_switchEthereumChain
 *   4902, and a `Chain` was given        wallet_addEthereumChain from it, then the switch again
 *   4902, and only an id                 SignerError UnknownChain
 *   -32600                               as 4902: what Rainbow answers
 *   4001                                 SignerRejected
 * eth_chainId                            where the wallet is after the switch, for two seconds: see
 *                                        `signer/wallet/chain.ts`
 * ```
 */
import { Array as Arr, type Duration, Effect, Option, Schema, type Scope } from "effect";
import type * as Chain from "../../chain/Chain.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hex from "../../primitives/Hex.ts";
import type * as Method from "../../rpc/Method.ts";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import { SignerRejected, SignerError } from "../../signer/errors.ts";
import type { Prompting } from "../../signer/wallet/chain.ts";
import { type Link, listen } from "../../signer/wallet/link.ts";
import { failure, orUnknownChain, refusal } from "../../signer/wallet/failures.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { requests } from "../../transport/requests.ts";
import { Transport } from "../../transport/service.ts";
import type { Wallet as Listed } from "../service.ts";
import type { Connected } from "./state.ts";

/** Sends requests to a wallet. */
export const over = (provider: Eip1193.Provider): Link =>
  Effect.provideService(Transport, requests(provider));

const chainId = Effect.mapError(Wallet.chainId(), failure("say which chain it is on"));

/** `chainId`, given up after `patience`: nobody is prompted for it. */
export const soonChainId = (patience: Duration.Input) =>
  Effect.timeoutOrElse(chainId, {
    duration: patience,
    orElse: () =>
      Effect.fail(
        new SignerError({
          reason: { _tag: "Unknown" },
          message: "The wallet did not say in time which chain it is on",
        }),
      ),
  });

/** The request that asks a wallet for its accounts, with a prompt or without one. */
export type Asks = Effect.Effect<ReadonlyArray<Address.Address>, Method.Error, Transport>;

/** What `accountsChanged` carries: the same as `eth_accounts` answers. */
export const accountsOf = Schema.decodeUnknownOption(Wallet.accounts.result);

/** What a wallet of the list says of itself, and the provider it says it with. */
export interface Answer {
  readonly provider: Eip1193.Provider;
  readonly connected: Connected;
  /**
   * The accounts it said last: those of `Connected`, or of an event since, until the scope closes.
   */
  readonly last: () => ReadonlyArray<Address.Address>;
}

/** The accounts a wallet gave, when there is one. */
const some = (accounts: ReadonlyArray<Address.Address>) =>
  Arr.isReadonlyArrayNonEmpty(accounts)
    ? Effect.succeed(accounts)
    : Effect.fail(
        new SignerError({
          reason: { _tag: "Unauthorized" },
          message: "The wallet gave no account",
        }),
      );

/**
 * A wallet's accounts and its chain, asked of the provider it gave: what a connection to it is
 * made of. The chain is waited for as long as `patience` says, or for as long as it takes. The user
 * may change account meanwhile, so its events are listened to from the moment it gave its accounts:
 * the scope is to last until the connection listens itself.
 */
export const answer = (
  wallet: Listed,
  provider: Eip1193.Provider,
  accounts: Asks,
  patience?: Duration.Input,
): Effect.Effect<Answer, SignerRejected | SignerError, Scope.Scope> =>
  Effect.gen(function* () {
    const ask = over(provider);
    let last: ReadonlyArray<Address.Address> = yield* ask(accounts).pipe(
      // a page shows them, and puts one in the link to an explorer: every digit is read
      Hex.withCheck("strict"),
      Effect.mapError(refusal("connect")),
      Effect.flatMap(some),
    );
    yield* listen(provider, {
      accountsChanged: (payload) => {
        last = Option.getOrElse(accountsOf(payload), () => last);
      },
    });
    const chain = yield* ask(patience === undefined ? chainId : soonChainId(patience));
    const connected: Connected = {
      _tag: "Connected",
      wallet: wallet.id,
      accounts: yield* some(last),
      chainId: chain,
      ...(wallet.host && { host: true }),
    };
    return { provider, connected, last: () => last };
  });

/**
 * A chain as a wallet is offered it (EIP-3085): its public URLs, and never the transport the
 * program reaches it with, whose URL may hold a key.
 */
const offered = (chain: Chain.Chain) => ({
  chainId: chain.id,
  chainName: chain.name,
  nativeCurrency: chain.nativeCurrency,
  rpcUrls: chain.rpc.http,
  ...(chain.explorers === undefined || chain.explorers.length === 0
    ? {}
    : { blockExplorerUrls: chain.explorers.map((explorer) => explorer.url) }),
});

/** Offers a chain to the wallet. Rainbow says -32003 when the user refuses it, and not 4001. */
const add = (chain: Chain.Chain) =>
  Effect.catchReason(
    Wallet.addEthereumChain(offered(chain)),
    "RpcError",
    "TransactionRejected",
    () =>
      new SignerRejected({
        chainId: chain.id,
        message: `The user refused to add chain ${chain.id}`,
      }),
  );

/**
 * Asks the wallet to change chain. A wallet that does not know the chain is offered it, when a
 * `Chain` says what it is. Each of the three requests goes through `prompting`.
 */
export const switchTo = (
  chain: number | Chain.Chain,
  prompting: Prompting,
): Effect.Effect<void, SignerRejected | SignerError, Transport> => {
  const id = typeof chain === "number" ? chain : chain.id;
  const change = prompting(Wallet.switchEthereumChain({ chainId: id }));
  const known = change.pipe(
    orUnknownChain((cause) =>
      Effect.fail(
        new SignerError({
          reason: { _tag: "UnknownChain" },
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
      : change.pipe(orUnknownChain(() => Effect.andThen(prompting(add(chain)), known)));
  return added.pipe(
    Effect.mapError((error) =>
      error._tag === "SignerError" || error._tag === "SignerRejected"
        ? error
        : refusal(`switch to chain ${id}`, id)(error),
    ),
    Effect.asVoid,
  );
};
