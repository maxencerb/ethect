/**
 * What a transaction costs on an OP Stack chain. Its gas is one part. The chain also charges what
 * it pays to publish the transaction on the L1 and, on some chains, a fee of its operator.
 */
import { Effect, Option } from "effect";
import * as Call from "../call/Call.ts";
import { failureOf } from "../call/read.ts";
import * as Fn from "../contract/Fn.ts";
import { unknown } from "../contract/internal/revert.ts";
import * as Transaction from "../crypto/Transaction.ts";
import { ask } from "../internal/ask.ts";
import { chainId } from "../internal/chainId.ts";
import type * as Address from "../primitives/Address.ts";
import { getTransactionCount } from "../rpc/namespaces/eth/state.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import * as Fees from "../signer/local/fees.ts";
import { single } from "../signer/local/gas.ts";
import type * as Transport from "../transport/Transport.ts";
import { TxUnsupported } from "../tx/errors.ts";
import type * as Tx from "../tx/Tx.ts";
import { GasPriceOracle, getOperatorFee } from "./GasPriceOracle.ts";
import { GAS_PRICE_ORACLE } from "./predeploys.ts";

/** What a transaction costs, in wei. */
export interface Fee {
  /** Its gas, at the price of the chain. */
  readonly execution: bigint;
  /** Its bytes, published on the L1. */
  readonly l1: bigint;
  /** What the operator of the chain adds. Many ask for nothing. */
  readonly operator: bigint;
  /** The three together. The ether the transaction sends is not in it. */
  readonly total: bigint;
}

/** What a transaction would cost, and the gas it would use. */
export interface Estimate extends Fee {
  readonly gas: bigint;
}

const feeOf = (execution: bigint, l1: bigint, operator: bigint): Fee => ({
  execution,
  l1,
  operator,
  total: execution + l1 + operator,
});

/** The price of a unit of gas now, under these fees. */
const priceOf = (fees: Fees.Fees, base: bigint): bigint => {
  if (fees.gasPrice !== undefined) return fees.gasPrice;
  const { maxFeePerGas: cap = 0n, maxPriorityFeePerGas: tip = 0n } = fees;
  return base + tip < cap ? base + tip : cap;
};

/** The oracles made before a chain could have a fee of its operator do not have this. */
const operatorFee = Fn.optional(getOperatorFee);

/**
 * What a call would cost, sent now from an account. A call that would revert fails with its
 * revert, as it does when it is read.
 *
 * ```text
 * service   Call.Reader, Transport
 * RPC       together: eth_estimateGas, eth_getTransactionCount, eth_getBlockByNumber and
 *           eth_maxPriorityFeePerGas, but for what `fields` sets. Then one eth_call for both
 *           fees of the GasPriceOracle
 * ```
 */
export const estimate: <A, E, F>(
  call: Call.Call<A, E, F>,
  options: {
    /** The account that would send it. */
    readonly from: Address.Address;
    /** Transaction fields: what is set is not asked for. */
    readonly fields?: Tx.Fields;
  },
) => Effect.Effect<
  Estimate,
  E | F | Tx.Unsupported | Call.Error,
  Call.Reader | Transport.Transport
> = Effect.fnUntraced(function* (call: Call.Call<any, any, any>, { from, fields = {} }) {
  const encoded = yield* Call.encode(call);
  const market = yield* Fees.market;
  const asked = yield* Effect.all(
    {
      chainId,
      gas: single(from, encoded, fields).pipe(
        Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
          Effect.fail(failureOf(call as never, unknown(data ?? "0x"))),
        ),
      ),
      fees: Fees.of(fields, market),
      base: market.base,
      nonce:
        fields.nonce === undefined
          ? ask(getTransactionCount(from, "pending"))
          : Effect.succeed(fields.nonce),
    },
    { concurrency: "unbounded" },
  );
  const { base = 0n, fees, ...transaction } = asked;
  // The oracle is given the transaction as it would be signed: its size is what is charged.
  const serialized = yield* Effect.mapError(
    Transaction.serialize({ ...encoded, ...fields, ...fees, ...transaction }),
    ({ message }) => new TxUnsupported({ reason: "signing", message }),
  );
  const { l1, operator } = yield* Call.all({
    l1: GasPriceOracle.getL1Fee(serialized),
    operator: operatorFee(asked.gas).at(GAS_PRICE_ORACLE),
  });
  const asks = Option.getOrElse(operator, () => 0n);
  return { gas: asked.gas, ...feeOf(asked.gas * priceOf(fees, base), l1, asks) };
});

/**
 * The transactions that pay for nothing: a deposit (`0x7e`), whose gas was bought on the L1, and
 * what the sequencer adds at the end of a block (`0x7d`), which nobody sent. Their receipts
 * hold the numbers of the operator all the same: those are the block's.
 */
const FREE: ReadonlyArray<Receipt.Receipt["type"]> = ["0x7e", "0x7d"];

/** What the operator charged for the gas of a transaction, from the two numbers of its receipt. */
const operatorOf = (receipt: Receipt.Receipt): bigint => {
  const { type, gasUsed, operatorFeeScalar, operatorFeeConstant, daFootprintGasScalar } = receipt;
  if (FREE.includes(type)) return 0n;
  const scaled = gasUsed * (operatorFeeScalar ?? 0n);
  // the unit of the scalar changed with the fork that also wrote `daFootprintGasScalar` in receipts
  const charged = daFootprintGasScalar === undefined ? scaled / 1_000_000n : scaled * 100n;
  return charged + (operatorFeeConstant ?? 0n);
};

/**
 * What a transaction did cost, from its receipt. On a chain that is not of the OP Stack, it is
 * the cost of its gas alone.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const paid = (receipt: Receipt.Receipt): Fee =>
  feeOf(
    receipt.gasUsed * (receipt.effectiveGasPrice ?? 0n),
    receipt.l1Fee ?? 0n,
    operatorOf(receipt),
  );
