/** Signers that only sign, alone: the module `SignOnly` by its own path, and never `@ethect/core`. */
import * as SignOnly from "@ethect/core/SignOnly";

type Provider = Parameters<typeof SignOnly.wallet>[0];

export const connected = SignOnly.connected();
export const pageOf = (wallets: Parameters<typeof SignOnly.page>[0]["wallets"]) =>
  SignOnly.page({ wallets, remember: false });
export const walletOf = (provider: Provider) => SignOnly.wallet(provider);
export const accountOf = (account: SignOnly.Account) => SignOnly.make(account);
export const keyOf = (key: Parameters<typeof SignOnly.privateKey>[0]) => SignOnly.privateKey(key);
