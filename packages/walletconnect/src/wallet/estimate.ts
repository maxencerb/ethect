/**
 * What a request costs, for the question a person says yes to.
 *
 * ```text
 * a transaction       Tx.estimate of its call, from its account. The gas and the cap of the fee are
 *                     set in the request that comes back: the signer goes no higher. The tip is left
 *                     to the signer: one with nothing to ask the node does not ask which nonce is
 *                     next either, and signs what another tab of this wallet sent, byte for byte.
 *                     The node takes the two for one, and a payment is lost
 *                     On a chain with no base fee there is no tip. The price is what is left to the
 *                     signer: the gas is set, and the most is that of now
 * several calls       the same for each. A signer finds the fee of each when it sends it: nothing is
 *                     set, and the most is that of now
 * anything else       nothing, and the node is not asked
 * ```
 */
import { Effect } from "effect";
import type { AbiError } from "@ethect/core/AbiError";
import type * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import * as Tx from "@ethect/core/Tx";
import type { Request } from "./service.ts";

/**
 * What a request costs beside the ether it sends, in wei: `fee` now, and `maxFee` at most. Show it,
 * then answer the `request` that comes with it, and not the one that was asked. In a transaction,
 * the gas and the highest fee are set, and the signer goes no higher than `maxFee`. On a chain with no
 * base fee only the gas is: the signer asks the price again, and may pass it.
 *
 * The fees of several calls are set when each is sent: their `maxFee` is that of now, and may be
 * passed. What signs a message, or only reads, costs nothing.
 *
 * It fails when the call would, or when no node says. The question can be asked all the same. It has
 * no time limit of its own: `Effect.timeout` gives it one.
 *
 * ```text
 * service   Transport.Chains, for the chain of the request
 * RPC       those of Tx.estimate: eth_estimateGas for one call, eth_simulateV1 for several,
 *           eth_getBlockByNumber("latest") and eth_maxPriorityFeePerGas
 * ```
 */
export const estimate = (
  request: Request,
): Effect.Effect<
  { readonly fee: bigint; readonly maxFee: bigint; readonly request: Request },
  | Tx.Reverted<never>
  | Tx.Unsupported
  | Signer.Error
  | AbiError
  | Transport.Error
  | Transport.UnknownChain,
  Transport.Chains
> => {
  const { ask, chainId } = request;
  switch (ask._tag) {
    case "Transaction":
      return Tx.estimate(ask.call, { from: ask.from, fields: ask.fields }).pipe(
        Effect.map(
          ({
            fee,
            fields: [{ gasPrice: _price, maxPriorityFeePerGas: _tip, ...held }],
            maxFee,
          }) => ({
            fee,
            maxFee,
            request: { ...request, ask: { ...ask, fields: { ...held, ...ask.fields } } },
          }),
        ),
        Transport.on(chainId),
      );
    case "Calls":
      return Tx.estimate(ask.calls, { from: ask.from }).pipe(
        Effect.map(({ fee, maxFee }) => ({ fee, maxFee, request })),
        Transport.on(chainId),
      );
    default:
      return Effect.succeed({ fee: 0n, maxFee: 0n, request });
  }
};
