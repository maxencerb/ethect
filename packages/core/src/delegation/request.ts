import type * as Address from "../primitives/Address.ts";
import type { Authorizer, Sender } from "../signer/service.ts";

/** What a submit is asked with for the account that sends to take the code of a contract. */
export type Delegating = NonNullable<Parameters<Sender["Service"]["submit"]>[0]["delegate"]>;

/** The request that `account` takes the code of `address` on a chain, signed by `authorizer`. */
export const delegating =
  (authorizer: Authorizer["Service"], address: Address.Address) =>
  (account: Address.Address, chainId: number): Delegating => ({
    address,
    authorize: (nonce) => authorizer.signAuthorization(account, { chainId, address, nonce }),
  });
