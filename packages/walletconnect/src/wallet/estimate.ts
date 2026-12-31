/**
 * What a request costs, for the question a person says yes to.
 *
 * ```text
 * a transaction       Tx.estimate of its call, from its account. The gas and the cap of the fee are
 *                     set in the request that comes back: a local key goes no higher. The tip is left
 *                     to the signer: one with nothing to ask the node does not ask which nonce is
 *                     next either, and signs what another tab of this wallet sent, byte for byte.
 *                     The node takes the two for one, and a payment is lost
 *                     When the wallet sends on a chain with no base fee, it asks the price again.
 *                     When it only signs it keeps the price: it takes no nonce for a send
 * several calls       the same for each. A signer finds the fee of each when it sends it: nothing is
 *                     set, and the most is that of now
 * anything else       nothing, and the node is not asked
 * ```
 */
import { Effect } from "effect";
import type * as Abi from "@ethect/core/Abi";
import type * as Signer from "@ethect/core/Signer";
import * as Transport from "@ethect/core/Transport";
import * as Tx from "@ethect/core/Tx";
import type { Request } from "./service.ts";

/**
 * What the calls cost in gas, in wei: `fee` now, and `maxFee` at their gas limit and highest price.
 * Show it, then answer the `request` that comes with it. For a transaction signed by a local key,
 * the gas and the highest fee are set, and the key goes no higher than `maxFee`. When the wallet
 * sends on a chain with no base fee, only the gas is set: it asks the price again, and may pass it.
 *
 * A smart account pays for more than its calls, and another wallet may set its own fees. To hold
 * the signer to a limit, put `Tx.maxFee` around `Wallet.answer`. A signer that cannot keep it is
 * refused.
 *
 * The fees of several calls are set when each is sent: their `maxFee` is that of now, and may be
 * passed. What signs a message, or only reads, costs nothing.
 *
 * It can fail on a revert or when no node answers. A transaction whose gas is set skips the gas
 * estimate: a revert may go unseen. It has no time limit of its own: `Effect.timeout` gives it one.
 *
 * ```text
 * service   Transport.Chains, for the chain of the request
 * RPC       those of Tx.estimate: eth_estimateGas for one call, eth_simulateV1 for several,
 *           eth_getBlockByNumber("latest"), eth_maxPriorityFeePerGas or eth_gasPrice as needed
 * ```
 */
export const estimate = (
  request: Request,
): Effect.Effect<
  { readonly fee: bigint; readonly maxFee: bigint; readonly request: Request },
  | Tx.Reverted<never>
  | Tx.Unsupported
  | Signer.Error
  | Abi.Error
  | Transport.Error
  | Transport.UnknownChain,
  Transport.Chains
> => {
  const { ask, chainId } = request;
  switch (ask._tag) {
    case "Transaction":
      return Tx.estimate(ask.call, { from: ask.from, fields: ask.fields }).pipe(
        Effect.map(
          ({ fee, fields: [{ gasPrice, maxPriorityFeePerGas: _tip, ...held }], maxFee }) => ({
            fee,
            maxFee,
            request: {
              ...request,
              ask: {
                ...ask,
                fields: {
                  ...held,
                  ...(!ask.sends && gasPrice !== undefined && { gasPrice }),
                  ...ask.fields,
                },
              },
            },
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
