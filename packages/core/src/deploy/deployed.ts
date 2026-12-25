/** Where a contract is, once it was deployed. */
import { Data, Effect } from "effect";
import type { AbiError } from "../errors/AbiError.ts";
import { ask } from "../internal/ask.ts";
import type * as Address from "../primitives/Address.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../transport/service.ts";
import { address, type Deterministic } from "./deterministic.ts";
import { factory } from "./explain.ts";

/** There is no contract to give the address of. */
export class NotDeployed extends Data.TaggedError("NotDeployed")<{
  /** Where there is no code, for a deterministic deployment. */
  readonly at?: Address.Address;
  /** The receipt that names no contract. */
  readonly receipt?: Receipt.Receipt;
  readonly message: string;
}> {}

/**
 * The contract a transaction deployed, as its receipt says. A transaction that called something,
 * the factory of a deterministic deployment included, names none: `NotDeployed`.
 */
export const deployed = (receipt: Receipt.Receipt): Effect.Effect<Address.Address, NotDeployed> => {
  const { contractAddress, status, transactionHash } = receipt;
  // a node names the address of a deployment that reverted too, and nothing is there
  if (status === "reverted") {
    const message = `The transaction ${transactionHash} reverted: it deployed no contract`;
    return Effect.fail(new NotDeployed({ receipt, message }));
  }
  if (contractAddress) return Effect.succeed(contractAddress);
  const message = `The transaction ${transactionHash} names no contract it deployed. Deploy.find gives the one of a deterministic deployment`;
  return Effect.fail(new NotDeployed({ receipt, message }));
};

/**
 * The contract of a deterministic deployment, where there is code at its address, and
 * `NotDeployed` where there is none: before it is sent, or on a chain without the factory.
 *
 * ```text
 * service   Transport
 * RPC       eth_getCode
 * ```
 */
export const find: <F>(
  deployment: Deterministic<any, any, F>,
) => Effect.Effect<
  Address.Address,
  NotDeployed | AbiError | F | Transport.Error,
  Transport.Transport
> = Effect.fnUntraced(function* (deployment: Deterministic<any, any, any>) {
  const at = yield* address(deployment);
  if ((yield* ask(getCode(at))) !== "0x") return at;
  const message = `There is no contract at ${at}: it was not deployed on this chain, or the chain does not have the factory ${factory}`;
  return yield* new NotDeployed({ at, message });
}) as never;
