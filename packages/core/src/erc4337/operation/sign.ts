import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type * as Address from "../../primitives/Address.ts";
import { SignerError, type SignerRejected } from "../../signer/errors.ts";
import { Bundler } from "../bundler/service.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import type { Unsigned, UserOperation } from "../UserOperation.ts";
import { hash } from "./hash.ts";

/** Whether both are the same address, in whichever case. The one of an operation can be anything. */
const same = (given: unknown, own: Address.Address) =>
  String(given).toLowerCase() === own.toLowerCase();

const unauthorized = (message: string) =>
  Effect.fail(new SignerError({ reason: { _tag: "Unauthorized" }, message }));

/**
 * Has an account sign an operation. It is hashed here, for the chain of the bundler, and shown to
 * what owns the account: a key, a passkey, a wallet. The key of an account that this operation
 * delegates (EIP-7702) signs its authorization too, once the operation is signed.
 *
 * The operation can come from elsewhere, so it has to be the account's: of its address, and with an
 * authorization for its own contract. The one who has another authorization has the account.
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
    const { eip7702Auth, sender } = operation;
    const { address, delegation } = account;
    if (!same(sender, address)) {
      return yield* unauthorized(`The operation is of ${sender}, and the account is ${address}`);
    }
    if (eip7702Auth && !delegation) {
      return yield* unauthorized(
        `The account ${address} signs no authorization to delegate to ${eip7702Auth.address}`,
      );
    }
    if (delegation && eip7702Auth && !same(eip7702Auth.address, delegation.address)) {
      return yield* unauthorized(
        `The operation delegates to ${eip7702Auth.address}, and the account runs ${delegation.address}`,
      );
    }
    const { chainId } = yield* Bundler;
    const on = { entryPoint: account.entryPoint, chainId };
    const signature = yield* account.signUserOperation({
      ...on,
      operation,
      hash: yield* hash(operation, on),
    });
    if (eip7702Auth === undefined || delegation === undefined) return { ...operation, signature };
    const authorized = yield* delegation.authorize({
      chainId,
      address: delegation.address,
      nonce: Number(eip7702Auth.nonce),
    });
    return { ...operation, eip7702Auth: authorized, signature };
  });
