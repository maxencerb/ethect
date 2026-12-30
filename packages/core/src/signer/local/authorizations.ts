/**
 * The authorizations (EIP-7702) a transaction carries, checked before it is signed. The chain
 * passes over one it does not take, and the transaction goes on without the code it was to give:
 * one the chain is sure not to take fails here.
 *
 * | The authorization is                       | `TxUnsupported` `Signing` says                |
 * | ------------------------------------------ | --------------------------------------------- |
 * | for another chain than the transaction's   | both chains                                   |
 * | signed by nobody                           | what is wrong with the signature              |
 * | at the nonce 2^64 - 1                      | that the chain takes none there               |
 * | the second of an account at a nonce, in    | the account and the nonce                     |
 * | all the transactions of a send             |                                               |
 * | of the account that sends, at a nonce that | which nonce it has to be signed for, and that |
 * | does not follow the transaction's          | `Tx.delegate` signs it for that one           |
 *
 * The nonce of another account is not checked: only the chain knows it. `Delegation.check` asks.
 */
import { Result } from "effect";
import * as Signed from "../../crypto/authorization.ts";
import { type Address, zero } from "../../primitives/Address.ts";
import type * as Authorization from "../../rpc/shapes/chain/Authorization.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";

/** The nonce no authorization is good at: no account goes past it. */
const LAST = 2n ** 64n - 1n;

const refused = (index: number, why: string) =>
  Result.fail(
    new TxUnsupported({
      reason: { _tag: "Signing" },
      message: `authorizationList[${index}] ${why}`,
    }),
  );

/** Why the chain would pass over an authorization that is signed for another one, if it is. */
export const elsewhere = (
  index: number,
  authorization: Authorization.Authorization,
  chainId: number,
): Result.Result<void, TxUnsupported> =>
  authorization.chainId === 0n || authorization.chainId === BigInt(chainId)
    ? Result.void
    : refused(
        index,
        `is signed for chain ${authorization.chainId}, and the transaction is for chain ${chainId}: the chain would pass over it`,
      );

/**
 * Those of `account` itself, in a transaction it sends. The chain raises the nonce of the
 * account before it reads the list, so the first is signed for the nonce after the
 * transaction's, and each takes one nonce. `seen` holds the authorizations of the transactions
 * that go out before it in the same send, and gains those of this one.
 */
export const ownOf = (
  account: Address,
  chainId: number,
  { authorizationList = [], nonce }: Tx.Fields,
  seen: Set<string> = new Set(),
): Result.Result<Authorization.List, TxUnsupported> => {
  const own: Array<Authorization.Authorization> = [];
  for (const [index, authorization] of authorizationList.entries()) {
    const isElsewhere = elsewhere(index, authorization, chainId);
    if (Result.isFailure(isElsewhere)) return Result.fail(isElsewhere.failure);
    const authority = Signed.recover(authorization);
    if (Result.isFailure(authority)) {
      return refused(
        index,
        `is signed by nobody, so the chain would pass over it: ${authority.failure.message}`,
      );
    }
    if (authorization.nonce === LAST) {
      return refused(
        index,
        `is at the nonce ${LAST}, the last there is: the chain takes none there`,
      );
    }
    const taken = `${authority.success} at the nonce ${authorization.nonce}`;
    if (seen.has(taken)) {
      return refused(index, `is the second of ${taken} in this send, and the chain takes one`);
    }
    seen.add(taken);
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

/** The signature of {@link unsigned}. */
const NOBODY = { yParity: 0, r: "0x1", s: "0x1" } as const;

/**
 * An authorization no one signed yet: with it, the rest of a transaction is checked and its gas is
 * measured first. A chain passes over one at that nonce before it reads an account (EIP-7702), so
 * it costs the same whatever anybody did. A node charges it for being there, and not for the code
 * that the signed one gives: that is {@link codeGas}.
 */
export const unsigned = (address: Address, chainId: number): Authorization.Authorization => ({
  chainId: BigInt(chainId),
  address,
  nonce: LAST,
  ...NOBODY,
});

/** Whether it is the one of {@link unsigned}. */
const isUnsigned = ({ nonce, r, s }: Authorization.Authorization): boolean =>
  nonce === LAST && r === NOBODY.r && s === NOBODY.s;

/** What the code of an account that delegates costs since Glamsterdam: 23 bytes, at 1,530 each. */
const CODE = 35_190n;

/**
 * The gas that an account pays for the code it takes, beside what was measured with
 * {@link unsigned}, on a chain that runs Glamsterdam (EIP-8037). Nothing for the zero address, which
 * takes the code away.
 *
 * An account that delegates already pays none of it, and its limit has it all the same: a revoke
 * that the node has not seen may be mined first. What is left of a limit is not paid.
 */
export const codeGas = (list: Authorization.List = []): bigint =>
  list.some((one) => isUnsigned(one) && one.address !== zero) ? CODE : 0n;

/** The fields with one more authorization, read after those they have. */
export const carrying = (
  fields: Tx.Fields,
  authorization: Authorization.Authorization,
): Tx.Fields => ({
  ...fields,
  authorizationList: [...(fields.authorizationList ?? []), authorization],
});
