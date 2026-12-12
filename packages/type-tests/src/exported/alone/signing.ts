/** Signers that only sign, alone: the module `Signing` by its own path, and never `@ethect/core`. */
import * as Signing from "@ethect/core/Signing";

type Provider = Parameters<typeof Signing.wallet>[0];

export const connected = Signing.connected();
export const walletOf = (provider: Provider) => Signing.wallet(provider);
export const accountOf = (account: Signing.Account) => Signing.make(account);
export const keyOf = (key: Parameters<typeof Signing.privateKey>[0]) => Signing.privateKey(key);
