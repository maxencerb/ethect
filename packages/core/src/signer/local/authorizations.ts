/**
 * The authorizations (EIP-7702) a transaction carries, checked before it is signed. The chain
 * passes over one it does not take, and the transaction goes on without the code it was to give:
 * one the chain is sure not to take fails here.
 *
 * | The authorization is                       | `TxUnsupported` `"signing"` says                 |
 * | ------------------------------------------ | ------------------------------------------------ |
 * | for another chain than the transaction's   | both chains                                      |
 * | signed by nobody                           | what is wrong with the signature                 |
 * | of the account that sends, at a nonce that | which nonce it has to be signed for, and that    |
 * | does not follow the transaction's          | `Tx.delegate` signs it for that one              |
 *
 * The nonce of another account is not checked: only the chain knows it. `Delegation.check` asks.
 */
import { Result } from "effect";
import * as Signed from "../../crypto/authorization.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Authorization from "../../rpc/shapes/chain/Authorization.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";

const refused = (index: number, why: string) =>
  Result.fail(
    new TxUnsupported({
      reason: "signing",
      message: `authorizationList[${index}] ${why}`,
    }),
  );

/**
 * Those of `account` itself, in a transaction it sends. The chain raises the nonce of the
 * account before it reads the list, so the first is signed for the nonce after the
 * transaction's, and each takes one nonce.
 */
export const ownOf = (
  account: Address.Address,
  chainId: number,
  { authorizationList = [], nonce }: Tx.Fields,
): Result.Result<Authorization.List, TxUnsupported> => {
  const own: Array<Authorization.Authorization> = [];
  for (const [index, authorization] of authorizationList.entries()) {
    if (authorization.chainId !== 0n && authorization.chainId !== BigInt(chainId)) {
      return refused(
        index,
        `is signed for chain ${authorization.chainId}, and the transaction is for chain ${chainId}: the chain would pass over it`,
      );
    }
    const authority = Signed.recover(authorization);
    if (Result.isFailure(authority)) {
      return refused(
        index,
        `is signed by nobody, so the chain would pass over it: ${authority.failure.message}`,
      );
    }
    if (authority.success !== account) continue;
    if (nonce === undefined) {
      return refused(
        index,
        "is of the account that sends the transaction, whose nonce is not set: it has to be the one before that of the authorization. Tx.delegate signs an authorization for the nonce the transaction takes",
      );
    }
    const expected = nonce + 1 + own.length;
    if (authorization.nonce !== BigInt(expected)) {
      return refused(
        index,
        `is of the account that sends the transaction at the nonce ${nonce}, and signed for ${authorization.nonce} rather than ${expected}: the chain would pass over it. Tx.delegate signs it for the right one`,
      );
    }
    own.push(authorization);
  }
  return Result.succeed(own);
};

/** An authorization no one signed yet: with it, what else a transaction holds is checked first. */
export const unsigned = (
  address: Address.Address,
  chainId: number,
): Authorization.Authorization => ({
  chainId: BigInt(chainId),
  address,
  nonce: 0n,
  yParity: 0,
  r: "0x1",
  s: "0x1",
});

/** The fields with one more authorization, read after those they have. */
export const carrying = (
  fields: Tx.Fields,
  authorization: Authorization.Authorization,
): Tx.Fields => ({
  ...fields,
  authorizationList: [...(fields.authorizationList ?? []), authorization],
});
