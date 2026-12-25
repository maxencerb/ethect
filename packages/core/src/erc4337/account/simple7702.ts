/**
 * An account with a key that runs `Simple7702Account`, the contract of the authors of ERC-4337
 * for EIP-7702: `eip7702` with that contract. It is called with execute for one call, and with
 * executeBatch for several. What one of several reverts with comes out with its index.
 */
import { Effect } from "effect";
import * as Fn from "../../contract/Fn.ts";
import * as Delegation from "../../delegation/Delegation.ts";
import type * as Address from "../../primitives/Address.ts";
import type { SignerError } from "../../signer/errors.ts";
import type { Authorizer, Signer } from "../../signer/service.ts";
import { v08, v09 } from "../EntryPoint.ts";
import type { SmartAccount } from "../SmartAccount.ts";
import { delegated, eip7702, type Eip7702Options } from "./eip7702.ts";
import { execute } from "./execute.ts";

/** Which key the account is, and which version of the contract it runs. */
export interface Simple7702Options {
  /** Which account of the signer it is. Default: its first one. */
  readonly owner?: Address.Address;
  /** The entry point its operations go through: there is one contract for each. Default `"0.8"`. */
  readonly version?: "0.8" | "0.9";
}

/** The contract of an entry point, and what the account is made with. */
const contractOf = ({ owner, version = "0.8" }: Simple7702Options) => {
  const delegate: Delegation.Delegate = {
    address:
      version === "0.8"
        ? Delegation.simple7702.address
        : ("0xa46cc63ebf4bd77888aa327837d20b23a63a56b5" as Address.Address),
    encode: (calls) =>
      // without a `to` it is a deployment: refused in the words of a batch
      calls.length === 1 && calls[0]?.to
        ? Fn.encodeCall(execute(calls[0].to, calls[0].value, calls[0].data))
        : Delegation.simple7702.encode(calls),
  };
  const options: Eip7702Options = { entryPoint: version === "0.8" ? v08 : v09, owner };
  return [delegate, options] as const;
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
export const simple7702Delegated = (
  options: Simple7702Options = {},
): Effect.Effect<SmartAccount, SignerError, Signer> => delegated(...contractOf(options));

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
): Effect.Effect<SmartAccount, SignerError, Signer | Authorizer> => eip7702(...contractOf(options));
