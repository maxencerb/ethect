/**
 * Signers that sign and send nothing: a local key, anything that signs a digest, an account,
 * a wallet, or the wallet an app is connected to. Each is a `Layer` that provides
 * `Signer.Signer`, and with a key `Signer.Authorizer` and `Signer.Digests` too. A program that
 * only signs ships no nonce, gas, fee or submission with one. A program that sends does not
 * compile with one: it still needs `Signer.Sender`.
 */
import { type Config, type Duration, Effect, Layer, type Redacted } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { connecting } from "../wallets/connection/page.ts";
import type { Connection } from "../wallets/connection/service.ts";
import type { CookieOptions } from "../wallets/Connection.ts";
import type { Wallets } from "../wallets/service.ts";
import { signing } from "./connected.ts";
import type { SignerError, SignerRejected } from "./errors.ts";
import { authorizations, authorizes, messages } from "./local/account.ts";
import { signing as ofDigests } from "./local/digests.ts";
import { signatures as ofSign } from "./local/fromSign.ts";
import { signatures as ofKey, signaturesConfig } from "./local/privateKey.ts";
import * as Local from "./local/signs.ts";
import { type Authorizer, type Digests, Signer } from "./service.ts";
import type { AuthorizingAccount, DigestAccount, TypedData } from "./Signer.ts";
import * as Wallet from "./wallet/make.ts";

/**
 * An account that signs messages and typed data itself: a `Signer.Account` without
 * `signTransaction`. Each function gives a signature, `r ‖ s ‖ v` in 65 bytes or `r ‖ s` in 64.
 */
export interface Account {
  readonly address: Address.Address;
  readonly signMessage: (message: Hex.Hex) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
  readonly signTypedData: (data: TypedData) => Effect.Effect<Hex.Hex, SignerRejected | SignerError>;
}

/**
 * A local key that signs, and sends nothing. Always a `Redacted`: a plain string does not
 * compile, and the key is never written anywhere. A value that is not a key fails the layer
 * with `SignerError` `InvalidKey`. No node is asked anything.
 */
export const privateKey = (
  key: Redacted.Redacted<string>,
): Layer.Layer<Signer | Authorizer | Digests, SignerError> => ofDigests(ofKey(key));

/**
 * Layer: {@link privateKey}, with a key that a `Config` says:
 * `SignOnly.privateKeyConfig(Config.Redacted("PRIVATE_KEY"))`.
 *
 * It is read as `Signer.privateKeyConfig` reads it. A variable that is not set fails the layer with
 * `SignerError` `MissingKey`, and one that holds no key with `InvalidKey`. The message names the
 * variable, and never what is in it.
 */
export const privateKeyConfig = (
  config: Config.Config<Redacted.Redacted<string>>,
): Layer.Layer<Signer | Authorizer | Digests, SignerError> => ofDigests(signaturesConfig(config));

/**
 * Anything that signs a digest, a KMS or an HSM, as a signer that sends nothing. Every
 * signature has to recover `address`.
 */
export const fromSign = (signer: DigestAccount): Layer.Layer<Signer | Authorizer | Digests> =>
  ofDigests(Effect.succeed(ofSign(signer)));

/**
 * An account that signs messages and typed data itself, as a signer that sends nothing. One
 * that signs authorizations too is an `Authorizer`. Every signature has to recover `address`.
 */
export const make: {
  /** An account that signs messages, typed data and authorizations itself, and sends nothing. */
  (account: Omit<AuthorizingAccount, "signTransaction">): Layer.Layer<Signer | Authorizer>;
  /** An account that signs messages and typed data itself, as a signer that sends nothing. */
  (account: Account): Layer.Layer<Signer>;
} = (account: Account): Layer.Layer<any> =>
  authorizes(account)
    ? Local.signing(Effect.succeed({ ...messages(account), ...authorizations(account) }))
    : Layer.succeed(Signer)(Local.signer(messages(account)));

/**
 * An EIP-1193 wallet that signs messages and typed data, and sends nothing: `eth_accounts`,
 * `personal_sign`, `eth_signTypedData_v4`. Typed data for a chain is signed on that chain:
 * `onWrongChain` says what happens when the wallet is on another one, as for `Signer.wallet`.
 */
export const wallet = (
  provider: Eip1193.Provider,
  options?: { readonly onWrongChain?: "switch" | "fail" },
): Layer.Layer<Signer> => Layer.effect(Signer)(Wallet.signer(provider, options));

/**
 * The wallet the app is connected to, whichever it is at the time, as a signer that sends
 * nothing. Its accounts are those of the connection. It asks the wallet to change chain by itself,
 * before typed data for another one: `onWrongChain: "fail"` has it never do so.
 */
export const connected = (options?: {
  readonly onWrongChain?: "switch" | "fail";
}): Layer.Layer<Signer, never, Connection> => signing(options);

/**
 * Layer: the wallets of a page that signs in, and sends nothing. It is `Connection.page` with
 * `SignOnly.connected` in place of `Signer.connected`: it lists the wallets, connects the one the
 * user picks, and signs with it. A cookie remembers that wallet for a year, and it is asked again
 * when the page opens, without a prompt. A wallet the page runs inside may prompt then.
 * `remember: false` does neither.
 *
 * ```ts
 * const App = SignOnly.page({ wallets: Wallets.browser });
 * ```
 */
export const page = <E = never, R = never>(options: {
  /** Every wallet of the page: `Wallets.browser`, or several sources with `Wallets.all`. */
  readonly wallets: Layer.Layer<Wallets, E, R>;
  /** Whether the page finds its wallet again at the next visit: `true`, or how the cookie is. */
  readonly remember?: boolean | CookieOptions;
  /**
   * How long the wallet of the last visit is waited for: to show up, then to answer. Default 2
   * seconds.
   */
  readonly reconnectTimeout?: Duration.Input;
  /** Whether the wallet is asked to change chain for typed data on another one. Default `"switch"`. */
  readonly onWrongChain?: "switch" | "fail";
}): Layer.Layer<Signer | Connection | Wallets, E, R> =>
  Layer.provideMerge(signing(options), connecting(options));
