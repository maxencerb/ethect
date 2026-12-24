/**
 * An account with a key that runs `Simple7702Account`, the contract of the authors of ERC-4337
 * for EIP-7702. Its address is the one of the key, with what it holds there.
 *
 * ```text
 * calls       execute for one, executeBatch for several. What one of several reverts with comes
 *             out with its index
 * signature   the key's, of the operation as typed data
 * messages    signed as the key signs any: the contract recovers the account from them
 * ```
 */
import { Effect } from "effect";
import * as Fn from "../../contract/Fn.ts";
import * as Batch from "../../delegation/batch.ts";
import * as Delegation from "../../delegation/Delegation.ts";
import type * as Address from "../../primitives/Address.ts";
import type { SignerError } from "../../signer/errors.ts";
import { sender } from "../../signer/local/sender.ts";
import { failed } from "../../signer/local/signs.ts";
import { Authorizer, Signer } from "../../signer/service.ts";
import { v08, v09 } from "../EntryPoint.ts";
import { typedData } from "../operation/hash.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import { execute } from "./execute.ts";
import { STUB } from "./stub.ts";

export interface Simple7702Options {
  /** Which account of the signer it is. Default: its first one. */
  readonly owner?: Address.Address;
  /** The entry point its operations go through: there is one contract for each. Default `"0.8"`. */
  readonly version?: "0.8" | "0.9";
}

/** The contract of each entry point. */
const deployed = (version: NonNullable<Simple7702Options["version"]>) =>
  version === "0.8"
    ? { entryPoint: v08, address: Delegation.simple7702.address }
    : {
        entryPoint: v09,
        address: "0xa46cc63ebf4bd77888aa327837d20b23a63a56b5" as Address.Address,
      };

/**
 * The account of a key that runs the code of `Simple7702Account` already: somebody delegated it,
 * or `Delegation.set` did. What signs typed data is enough to act for it.
 *
 * ```text
 * service   Signer.Signer
 * RPC       none
 * ```
 */
export const simple7702Delegated = ({
  owner,
  version = "0.8",
}: Simple7702Options = {}): Effect.Effect<SmartAccount, SignerError, Signer> =>
  Effect.gen(function* () {
    const signer = yield* Signer;
    const address = yield* sender(signer, owner);
    const account: SmartAccount = {
      address,
      entryPoint: deployed(version).entryPoint,
      encodeCalls: (calls) =>
        calls.length === 1 && calls[0]
          ? Fn.encode(execute(calls[0].to, calls[0].value, calls[0].data))
          : Effect.sync(() => Batch.executeBatch(calls)),
      stubSignature: STUB,
      signUserOperation: ({ operation, ...on }) =>
        typedData(operation, on).pipe(
          Effect.mapError((error) => failed("Unknown", error.message)),
          Effect.flatMap((data) => signer.signTypedData(address, data)),
        ),
      signMessage: (message) => signer.signMessage(address, message),
      signTypedData: (data) => signer.signTypedData(address, data),
      revert: (data) => Batch.opened(Batch.EXECUTE_BATCH, data),
    };
    return account;
  });

/**
 * The account of a key, that runs the code of `Simple7702Account`. An operation that finds it
 * without code carries its authorization, so that the first one delegates it. An account that
 * runs another contract is left as it is: its operations are refused before anybody signs.
 *
 * It needs a signer with a key, as `Tx.delegate` does.
 *
 * ```text
 * service   Signer.Signer and Signer.Authorizer
 * RPC       none
 * ```
 */
export const simple7702 = (
  options: Simple7702Options = {},
): Effect.Effect<SmartAccount, SignerError, Signer | Authorizer> =>
  Effect.gen(function* () {
    const account = yield* simple7702Delegated(options);
    const authorizer = yield* Authorizer;
    return {
      ...account,
      delegation: {
        address: deployed(options.version ?? "0.8").address,
        authorize: (authorization) => authorizer.signAuthorization(account.address, authorization),
      },
    };
  });
