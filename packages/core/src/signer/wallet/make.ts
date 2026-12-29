import { Effect, type Scope } from "effect";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { requests } from "../../transport/requests.ts";
import { Transport } from "../../transport/service.ts";
import { irreplaceable } from "../irreplaceable.ts";
import type { Both, Signer } from "../service.ts";
import type { WalletOptions } from "../Signer.ts";
import * as Account from "./account.ts";
import * as Capabilities from "./capabilities.ts";
import * as Chain from "./chain.ts";
import { failure } from "./failures.ts";
import type { Link, Prompt, Shares } from "./link.ts";
import * as Signing from "./signing.ts";
import * as Status from "./status.ts";
import * as Submit from "./submit.ts";

/** What follows a connection knows of the wallet it builds a signer for. */
interface Followed {
  readonly told?: Chain.Told | undefined;
  readonly shares?: Shares;
}

/**
 * The link to the wallet, and how it is asked to sign on a chain: what its `Signer` and its
 * `Sender` share. One at a time, a signature of either moves the wallet to its chain.
 */
const linked = (
  provider: Eip1193.Provider,
  onWrongChain: Chain.OnWrongChain = "switch",
  { told, shares = () => Effect.void }: Followed = {},
) =>
  Effect.gen(function* () {
    const wallet: Link = Effect.provideService(Transport, requests(provider));
    const chain = yield* Chain.make(provider, wallet, onWrongChain, told);
    const accounts = wallet(Wallet.accounts()).pipe(Effect.mapError(failure("give its accounts")));
    const prompt: Prompt = (account, chainId, what, sign) =>
      chain.on(chainId, what, Effect.andThen(shares(account), sign));
    return { wallet, prompt, accounts };
  });

/**
 * The `Signer` service over an EIP-1193 provider, and nothing that sends: `eth_accounts`,
 * `personal_sign`, `eth_signTypedData_v4`. `SignOnly.wallet` is this as a layer. What follows a
 * connection builds one per wallet, each in a scope it closes when the wallet changes.
 */
export const signer = (
  provider: Eip1193.Provider,
  options: Pick<WalletOptions, "onWrongChain"> = {},
  followed?: Followed,
): Effect.Effect<Signer["Service"], never, Scope.Scope> =>
  Effect.map(linked(provider, options.onWrongChain, followed), ({ wallet, prompt, accounts }) => ({
    accounts,
    ...Signing.messages(provider, wallet, prompt),
  }));

/**
 * The `Signer` and `Sender` services over an EIP-1193 provider. They live as long as their
 * scope: the `Sender` listens to the provider's `accountsChanged`, which says when
 * capabilities may have changed, until the scope closes, and to nothing afterwards. An ask
 * for capabilities that nobody waits for any more runs on in that scope.
 *
 * `Signer.wallet` is this as a layer. What follows a connection builds one per
 * wallet, each in a scope it closes when the wallet changes.
 */
export const make = (
  provider: Eip1193.Provider,
  options: WalletOptions = {},
  followed?: Followed,
): Effect.Effect<Both, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { wallet, prompt, accounts } = yield* linked(provider, options.onWrongChain, followed);
    const capabilities = yield* Capabilities.make(
      provider,
      wallet,
      options.capabilitiesTimeout ?? "3 seconds",
    );
    return {
      signer: { accounts, ...Signing.messages(provider, wallet, prompt) },
      sender: {
        accounts,
        capabilities,
        submit: Submit.make(wallet, prompt, Account.make(), capabilities),
        replace: irreplaceable("speed it up or cancel it in the wallet. `Tx.wait` follows it"),
        status: Status.make(wallet),
        signTransaction: Signing.transaction(wallet, prompt),
      },
    };
  });
