/**
 * The domain a contract signs for, as it publishes it (ERC-5267): one read, and which of the five
 * fields are there.
 */
import { Data, Effect } from "effect";
import { bytes1, bytes32 } from "../abi/types/fixedBytes.ts";
import { array } from "../abi/types/array.ts";
import { string } from "../abi/types/elementary.ts";
import { address } from "../abi/types/hex.ts";
import { uint256 } from "../abi/types/integers.ts";
import type * as Call from "../call/Call.ts";
import * as Fn from "../contract/Fn.ts";
import { chainId as transportChainId } from "../internal/chainId.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Transport from "../transport/service.ts";
import type { Domain } from "./TypedData.ts";

/**
 * A domain that a contract publishes, and that nobody should sign for without looking. `message`
 * says why.
 */
export class DomainError extends Data.TaggedError("TypedDataDomainError")<{
  /**
   * - `OtherContract`: it is the domain of another contract, which would take the signature
   * - `OtherChain`: it is for another chain than the one the contract was read on
   * - `UnknownFields`: it has fields that EIP-712 does not define. `extensions` are the numbers of
   *   the standards that do, as the contract gives them
   */
  readonly reason:
    | { readonly _tag: "OtherContract"; readonly domain: Domain }
    | { readonly _tag: "OtherChain"; readonly domain: Domain }
    | { readonly _tag: "UnknownFields"; readonly extensions: ReadonlyArray<bigint> };
  readonly message: string;
}> {}

/** The five fields of a domain, in the order of the bits that say which are there. */
const eip712Domain = Fn.view("eip712Domain", {
  outputs: {
    fields: bytes1,
    name: string,
    version: string,
    chainId: uint256,
    verifyingContract: address,
    salt: bytes32,
    extensions: array(uint256),
  },
});

/**
 * Reads the domain a contract takes signatures for (ERC-5267), to sign typed data for a contract
 * you did not deploy, or whose version changes when it is upgraded:
 *
 * ```ts
 * const domain = yield* TypedData.domainOf(exchange);
 * const signature = yield* Signer.signTypedData(Order({ domain, message }));
 * ```
 *
 * It has the fields that the contract says it has, and no other: with one too many, the contract
 * would refuse the signature.
 *
 * A contract can publish the domain of another one, and a signature for it would be good there. So
 * a domain with another `verifyingContract` or another `chainId` is a failure, which holds it.
 *
 * ```text
 * service   Call.Reader, Transport
 * RPC       eth_call: eip712Domain(), and eth_chainId once for a transport given for no chain
 * ```
 */
export const domainOf: (
  contract: Address.Address,
) => Effect.Effect<Domain, DomainError | Call.Error, Call.Reader | Transport.Transport> =
  Effect.fnUntraced(function* (contract) {
    const { fields, extensions, ...values } = yield* eip712Domain().at(contract);
    const present = Number(fields);
    if (present > 0b11111 || extensions.length > 0) {
      return yield* new DomainError({
        reason: { _tag: "UnknownFields", extensions },
        message: `The domain of ${contract} has fields that EIP-712 does not define${extensions.length > 0 ? `: those of ERC-${extensions.join(", ERC-")}` : ""}`,
      });
    }
    const id = Number(values.chainId);
    const domain: Domain = {
      ...(present & 1 && { name: values.name }),
      ...(present & 2 && { version: values.version }),
      ...(present & 4 && { chainId: Number.isSafeInteger(id) ? id : values.chainId }),
      ...(present & 8 && { verifyingContract: values.verifyingContract }),
      ...(present & 16 && { salt: values.salt }),
    };
    const { chainId, verifyingContract } = domain;
    if (
      verifyingContract !== undefined &&
      verifyingContract.toLowerCase() !== contract.toLowerCase()
    ) {
      return yield* new DomainError({
        reason: { _tag: "OtherContract", domain },
        message: `The contract ${contract} publishes the domain of another one, ${verifyingContract}: a signature for it is good there`,
      });
    }
    if (chainId !== undefined) {
      const here = yield* transportChainId;
      if (chainId !== here) {
        return yield* new DomainError({
          reason: { _tag: "OtherChain", domain },
          message: `The contract ${contract} is on chain ${here}, and publishes a domain for chain ${chainId}`,
        });
      }
    }
    return domain;
  });
