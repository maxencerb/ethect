import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type { SignerError, SignerRejected } from "../../signer/errors.ts";
import { Bundler } from "../bundler/service.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import type { Unsigned, UserOperation } from "../UserOperation.ts";
import { hash } from "./hash.ts";

/**
 * Has an account sign an operation. It is hashed here, for the chain of the bundler, and shown to
 * what owns the account: a key, a passkey, a wallet.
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
    return { ...operation, signature };
  });
