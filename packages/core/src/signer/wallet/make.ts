import { Context, Effect, Layer, type Scope } from "effect";
import * as Wallet from "../../rpc/namespaces/Wallet.ts";
import type * as Eip1193 from "../../transport/Eip1193.ts";
import { eip1193 } from "../../transport/provider.ts";
import { Transport } from "../../transport/service.ts";
import type { Signer } from "../service.ts";
import * as Capabilities from "./capabilities.ts";
import * as Chain from "./chain.ts";
import { failure } from "./failures.ts";
import type { Link } from "./link.ts";
import * as Signing from "./signing.ts";
import * as Status from "./status.ts";
import * as Submit from "./submit.ts";

/** How a wallet signs. */
export interface Options {
  /**
   * What happens when a signature is for another chain than the one the wallet
   * is on: `"switch"` (the default) asks the wallet to change chain first,
   * `"fail"` fails with `SignerError` `"ChainMismatch"`.
   */
  readonly onWrongChain?: Chain.OnWrongChain;
}

/**
 * The `Signer` service over an EIP-1193 provider. It lives as long as its
 * scope: it listens to the provider's `accountsChanged` and `chainChanged`,
 * which say when capabilities may have changed, until the scope closes, and to
 * nothing afterwards.
 *
 * `Signer.wallet` is this as a layer. What follows a connection builds one per
 * wallet, each in a scope it closes when the wallet changes.
 */
export const make = (
  provider: Eip1193.Provider,
  options: Options = {},
): Effect.Effect<Signer["Service"], never, Scope.Scope> =>
  Effect.gen(function* () {
    const context = yield* Layer.build(eip1193(provider));
    const wallet: Link = Effect.provideService(Transport, Context.get(context, Transport));
    const chain = yield* Chain.make(wallet, options.onWrongChain ?? "switch");
    return {
      accounts: wallet(Wallet.accounts()).pipe(Effect.mapError(failure("give its accounts"))),
      capabilities: yield* Capabilities.make(provider, wallet),
      submit: Submit.make(wallet, chain),
      status: Status.make(wallet),
      ...Signing.make(wallet, chain),
    };
  });
