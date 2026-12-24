import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type { SignerError, SignerRejected } from "../../signer/errors.ts";
import { Bundler } from "../bundler/service.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import type { Unsigned, UserOperation } from "../UserOperation.ts";
import { hash } from "./hash.ts";

/**
 * Has an account sign an operation. It is hashed here, for the chain of the bundler, and shown to
 * what owns the account: a key, a passkey, a wallet. The key of an account that this operation
 * delegates (EIP-7702) signs its authorization too, once the operation is signed.
 *
 * ```text
 * service   Bundler, for its chain
 * RPC       none
 * ```
 */
export const sign: (
  account: SmartAccount,
  operation: Unsigned,
) => Effect.Effect<UserOperation, SignerRejected | SignerError | AbiError, Bundler> =
  Effect.fnUntraced(function* (account, operation) {
    const { chainId } = yield* Bundler;
    const on = { entryPoint: account.entryPoint, chainId };
    const signature = yield* account.signUserOperation({
      ...on,
      operation,
      hash: yield* hash(operation, on),
    });
    const { eip7702Auth } = operation;
    if (eip7702Auth === undefined || account.delegation === undefined) {
      return { ...operation, signature };
    }
    const { address, nonce } = eip7702Auth;
    const authorized = yield* account.delegation.authorize({
      chainId,
      address,
      nonce: Number(nonce),
    });
    return { ...operation, eip7702Auth: authorized, signature };
  });
