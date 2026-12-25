/** Delegation alone: `Delegation` by its own path, and never `@ethect/core`. */
import * as Delegation from "@ethect/core/Delegation";

type Account = Parameters<typeof Delegation.get>[0];

export const delegateOf = (account: Account) => Delegation.get(account);
export const fromCode = Delegation.fromCode("0x");
export const codeOf = (delegate: Account) => Delegation.toCode(delegate);
export const delegates = [Delegation.simple7702, Delegation.metaMask, Delegation.calibur];
export const own = (address: Account) => Delegation.erc7821(address);
export const delegated = (delegate: Account) => Delegation.set(delegate);
export const revoked = Delegation.revoke;
export const checked = (authorization: Parameters<typeof Delegation.check>[0]) =>
  Delegation.check(authorization);
export const digestOf = (authorization: Parameters<typeof Delegation.digest>[0]) => [
  Delegation.digest(authorization),
  Delegation.digestResult(authorization),
];
export const batching = Delegation.batching(Delegation.simple7702);
export const batched = <const Signer extends Parameters<typeof batching>[0]>(signer: Signer) =>
  batching(signer);
