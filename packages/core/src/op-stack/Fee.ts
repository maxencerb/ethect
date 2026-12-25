/**
 * What a transaction costs on an OP Stack chain. Its gas is one part. The chain also charges what
 * it pays to publish the transaction on the L1 and, on some chains, a fee of its operator.
 */
import { Effect, Option } from "effect";
import * as Call from "../call/Call.ts";
import * as Fn from "../contract/Fn.ts";
import * as Transaction from "../crypto/Transaction.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { ask } from "../internal/ask.ts";
import type { Input } from "../internal/calls.ts";
import { chainId } from "../internal/chainId.ts";
import { getTransactionCount } from "../rpc/namespaces/eth/state.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Address from "../primitives/Address.ts";
import type { SignerError } from "../signer/errors.ts";
import { carrying } from "../signer/local/authorizations.ts";
import type { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/Transport.ts";
import { TxUnsupported } from "../tx/errors.ts";
import { costs, summed } from "../tx/estimate.ts";
import type * as Tx from "../tx/Tx.ts";
import { GasPriceOracle, getOperatorFee } from "./GasPriceOracle.ts";
import { GAS_PRICE_ORACLE } from "./predeploys.ts";

/** What a transaction costs, in wei. */
export interface Fee {
  /** All of it: the three parts below. The ether the transaction sends is not in it. */
  readonly fee: bigint;
  /** Its gas, at the price of the chain. */
  readonly execution: bigint;
  /** Its bytes, published on the L1. */
  readonly l1: bigint;
  /** What the operator of the chain adds. Many ask for nothing. */
  readonly operator: bigint;
}

/**
 * What calls would cost, as `Tx.estimate` says it: `fee` now, `maxFee` at most, and the `fields` a
 * send needs. The parts are those of `fee`.
 *
 * `maxFee` is the gas limits at the fee caps, the fee of the operator for that gas, and twice the
 * `l1` of now. The chain has no cap for that part, and takes what the L1 costs when the
 * transaction is in a block: twice holds for five blocks of the L1, each with the most its price
 * can rise.
 */
export interface Estimate<
  out F extends ReadonlyArray<Tx.EstimatedFields> = ReadonlyArray<Tx.EstimatedFields>,
>
  extends Fee, Tx.Cost<F> {}

const feeOf = (execution: bigint, l1: bigint, operator: bigint): Fee => ({
  fee: execution + l1 + operator,
  execution,
  l1,
  operator,
});

/** The oracles made before a chain could have a fee of its operator do not have this. */
const operatorFee = Fn.optional(getOperatorFee);

/** What the L1 may cost more before the transaction is in a block: twice. */
const RISE = 2n;

/**
 * As long as a signature, and as hard to compress: the authorization that `Tx.delegate` adds is not
 * signed yet, and its bytes are charged as those of the signed one.
 */
const SIGNATURE = {
  r: "0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
  s: "0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8",
  yParity: 0,
} as const;

const sum = (parts: ReadonlyArray<bigint>): bigint =>
  parts.reduce((total, part) => total + part, 0n);

/**
 * What calls would cost, sent now, with what the chain charges beside their gas: `Tx.estimate` of
 * an L2. Sends nothing, and works even when the account cannot pay. The sender is the one of
 * `Tx.estimate`: with `{ from }` no signer is needed. `Tx.delegate`
 * and `Call.stateOverride` piped around it hold. `Tx.delegate` asks for the key of the account, and
 * nothing is signed with it here.
 *
 * ```text
 * service   Call.Reader, Transport, and Sender when no `from` is given
 * RPC       those of `Tx.estimate` and, beside them, eth_chainId once when the transport is given
 *           for no chain, and eth_getTransactionCount but for a nonce that is set. Then one
 *           eth_call for the fees of the GasPriceOracle, whatever the number of calls
 * ```
 */
export const estimate: <
  const I extends Tx.Sendable | ReadonlyArray<Tx.Sendable>,
  const O extends Tx.EstimateOptions = {},
>(
  calls: I,
  options?: Tx.Given<Tx.EstimateOptions, O>,
) => Effect.Effect<
  // one call has one set of fields, as in `Tx.estimate`
  Estimate<
    I extends ReadonlyArray<any> ? ReadonlyArray<Tx.EstimatedFields> : readonly [Tx.EstimatedFields]
  >,
  // the errors the calls declare
  | Tx.Reverted<Tx.Reverts<I>>
  // what a type of your own in the calls fails with
  | Tx.Fails<I>
  | Tx.Unsupported
  | SignerError
  | AbiError
  | Call.Error,
  // who sends is asked of the signer, unless it is given
  | Call.Reader
  | Transport.Transport
  | (O extends { readonly from: Address.Address } ? never : Sender)
> = Effect.fnUntraced(function* (input: Input, options?: Tx.EstimateOptions) {
  const { each, delegate, others } = yield* costs(input, options, (from, fields) =>
    Effect.all(
      {
        chain: chainId,
        first: fields.every(({ nonce }) => nonce !== undefined)
          ? Effect.succeed(0)
          : ask(getTransactionCount(from, "pending")),
      },
      { concurrency: "unbounded" },
    ),
  );
  const { chain, first } = others;
  // The oracle is given the transactions as they would be signed: their size is what is charged.
  const serialized = yield* Effect.forEach(each, ({ call, fields }, index) => {
    const sent =
      delegate === undefined || index > 0
        ? fields
        : carrying(fields, {
            ...SIGNATURE,
            chainId: BigInt(chain),
            address: delegate,
            nonce: BigInt((fields.nonce ?? first) + 1),
          });
    return Effect.mapError(
      Transaction.serialize({ ...call, nonce: first + index, ...sent, chainId: chain }),
      ({ message }) => new TxUnsupported({ reason: { _tag: "Signing" }, message }),
    );
  });
  const chargedFor = (gas: bigint) =>
    Effect.map(
      operatorFee(gas).at(GAS_PRICE_ORACLE),
      Option.getOrElse(() => 0n),
    );
  const read = yield* Effect.forEach(
    each,
    ({ used, fields }, index) =>
      Effect.all(
        {
          l1: GasPriceOracle.getL1Fee(serialized[index]!),
          operator: chargedFor(used),
          most: chargedFor(fields.gas),
        },
        { concurrency: "unbounded" },
      ),
    { concurrency: "unbounded" },
  );
  const gas = summed(each);
  const l1 = sum(read.map((one) => one.l1));
  return {
    ...feeOf(gas.fee, l1, sum(read.map(({ operator }) => operator))),
    maxFee: gas.maxFee + RISE * l1 + sum(read.map(({ most }) => most)),
    fields: gas.fields,
  } satisfies Estimate;
}) as never;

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
