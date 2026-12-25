/** Smart accounts alone: it imports `@ethect/core/erc4337`, and never `@ethect/core`. */
import { Bundler, Passkey, Paymaster, SmartAccount, UserOperation } from "@ethect/core/erc4337";
import { Effect, Layer } from "effect";

type Account = SmartAccount.SmartAccount;
type Calls = Parameters<typeof UserOperation.prepare>[1];

export const owned = SmartAccount.signer(SmartAccount.coinbase());
export const passkeyOf = (credential: Passkey.Credential) =>
  SmartAccount.sponsored(SmartAccount.coinbasePasskey(credential)).pipe(
    Layer.provide(Passkey.browser),
  );
export const services = <R>(chain: Parameters<typeof Bundler.layer<R>>[0]) =>
  Layer.merge(Bundler.layer(chain), Paymaster.layer(chain));
export const sent = (account: Account, calls: Calls) =>
  UserOperation.prepare(account, calls).pipe(
    Effect.flatMap((operation) => UserOperation.sign(account, operation)),
    Effect.flatMap((operation) =>
      UserOperation.pending(operation, { entryPoint: account.entryPoint, chainId: 8453 }),
    ),
    Effect.flatMap(UserOperation.send),
  );
