/** Signers alone: it imports the module `Signer` by its own path, and never `@ethect/core`. */
import * as Signer from "@ethect/core/Signer";

type Provider = Parameters<typeof Signer.wallet>[0];

export const connected = Signer.connected();
export const accounts = Signer.accounts;
export const signed = Signer.signMessage("hello");
export const walletOf = (provider: Provider) => Signer.wallet(provider);
export const either = <const Layers extends Parameters<typeof Signer.all>>(...layers: Layers) =>
  Signer.all(...layers);
