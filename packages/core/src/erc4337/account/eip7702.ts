/**
 * An account with a key that runs a contract (EIP-7702), for the entry points that know such
 * accounts: 0.8 and those after it. Its address is the one of the key, with what it holds there.
 *
 * ```text
 * calls       as the contract is told to run them: `encode` of its Delegate
 * signature   the key's, of the operation as typed data
 * messages    signed as the key signs any: the contract recovers the account from them
 * ```
 */
import { Effect } from "effect";
import * as Batch from "../../delegation/batch.ts";
import type { Delegate } from "../../delegation/Delegation.ts";
import type * as Address from "../../primitives/Address.ts";
import type { SignerError } from "../../signer/errors.ts";
import { sender } from "../../signer/local/sender.ts";
import { failed } from "../../signer/local/signs.ts";
import { Authorizer, Signer } from "../../signer/service.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import { typedData } from "../operation/hash.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import { STUB } from "./stub.ts";

/** The entry point of the account, and which key it is. */
export interface Eip7702Options {
  /** The entry point the contract obeys. It names one in its code, 0.8 or a later one. */
  readonly entryPoint: EntryPoint;
  /** Which account of the signer it is. Default: its first one. */
  readonly owner?: Address.Address | undefined;
}

/** The account of a key that runs the code of the contract already. */
export const delegated = (
  delegate: Delegate,
  { entryPoint, owner }: Eip7702Options,
): Effect.Effect<SmartAccount, SignerError, Signer> =>
  Effect.gen(function* () {
    const signer = yield* Signer;
    const address = yield* sender(signer, owner);
    // the function that runs a batch says how the contract gives the error of a call
    const batch = yield* Effect.orElseSucceed(delegate.encode([]), () => "0x" as const);
    const account: SmartAccount = {
      address,
      entryPoint,
      encodeCalls: (calls) => Batch.encoded(delegate, calls),
      stubSignature: STUB,
      signUserOperation: ({ operation, ...on }) =>
        typedData(operation, on).pipe(
          Effect.mapError((error) => failed({ _tag: "Unknown" }, error.message)),
          Effect.flatMap((data) => signer.signTypedData(address, data)),
        ),
      signMessage: (message) => signer.signMessage(address, message),
      signTypedData: (data) => signer.signTypedData(address, data),
      revert: (data) => Batch.opened(batch, data),
    };
    return account;
  });

/**
 * The account of a key that runs a contract of your own. An operation that finds it without code
 * carries its authorization, so that the first one delegates it. An account that runs another
 * contract is left as it is: its operations are refused before anybody signs.
 *
 * The contract has `validateUserOp`, which checks a signature of the key, and lets the entry point
 * run what `encode` of the delegate writes. A signer with a key is needed, as for `Tx.delegate`.
 *
 * ```text
 * service   Signer.Signer and Signer.Authorizer
 * RPC       none
 * ```
 */
export const eip7702 = (
  delegate: Delegate,
  options: Eip7702Options,
): Effect.Effect<SmartAccount, SignerError, Signer | Authorizer> =>
  Effect.gen(function* () {
    const account = yield* delegated(delegate, options);
    const authorizer = yield* Authorizer;
    return {
      ...account,
      delegation: {
        address: delegate.address,
        authorize: (authorization) => authorizer.signAuthorization(account.address, authorization),
      },
    };
  });
