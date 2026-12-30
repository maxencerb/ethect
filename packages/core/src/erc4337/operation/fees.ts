/**
 * The fees of an operation, under the maxima of a send.
 *
 * ```text
 * what was set            stays as it is: it fits, or nothing is signed
 * the rest                Bundler.fees, under `maxGasPrice`. The base fee is the node's: a bundler
 *                         says none
 * under `maxFee`          the cap is lowered, once the gas is known. Before the paymaster is asked,
 *                         for what was given of the gas, and once the bundler gave the rest
 * a paymaster signed      over the cap: it is not lowered any more. What it says of its own gas may
 *                         be more than it said first, so the sum is made again
 * ```
 */
import { BigInt as BigInts, Effect } from "effect";
import { Marking } from "../../internal/mark.ts";
import { fitted, market, within } from "../../signer/local/fees.ts";
import type * as Transport from "../../transport/service.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { SignerError } from "../../signer/errors.ts";
import { Bundler } from "../bundler/service.ts";
import type { EntryPoint } from "../EntryPoint.ts";
import type { Fees, Unsigned } from "../UserOperation.ts";

/** The fees that were set, of the two an operation has. */
export type Set = Pick<Tx.Fields, "maxFeePerGas" | "maxPriorityFeePerGas">;

/** The base fee of the node: the bundler says none. */
const baseFee = Effect.flatMap(market, ({ base }) => base);

/** The fees that were set, and those of the bundler for what was not. */
const suggested = ({
  maxFeePerGas: cap,
  maxPriorityFeePerGas: tip,
}: Set): Effect.Effect<Fees, Transport.Error, Bundler | Transport.Transport> =>
  cap !== undefined && tip !== undefined
    ? Effect.succeed({ maxFeePerGas: cap, maxPriorityFeePerGas: tip })
    : Effect.flatMap(Bundler, ({ fees }) =>
        Effect.map(fees, (asked) => {
          const maxFeePerGas =
            cap ?? (tip === undefined || tip < asked.maxFeePerGas ? asked.maxFeePerGas : tip);
          return {
            maxFeePerGas,
            maxPriorityFeePerGas: BigInts.min(tip ?? asked.maxPriorityFeePerGas, maxFeePerGas),
          };
        }),
      );

/** The fees of an operation, under the `maxGasPrice` of its send. */
export const feesOf = (set: Set, maxGasPrice: bigint | undefined) =>
  Effect.gen(function* () {
    return yield* within(yield* suggested(set), set, baseFee, maxGasPrice, yield* Marking);
  });

/**
 * All the gas that an operation may be charged for. Entry point 0.6 has no limits of the paymaster:
 * each of its two calls has as much as the check of the account.
 */
const gasOf = (operation: Unsigned, { version }: EntryPoint): bigint => {
  const { paymaster, callGasLimit, verificationGasLimit, preVerificationGas } = operation;
  const { paymasterVerificationGasLimit = 0n, paymasterPostOpGasLimit = 0n } = operation;
  const own = callGasLimit + verificationGasLimit + preVerificationGas;
  if (paymaster === undefined) return own;
  return version === "0.6"
    ? own + 2n * verificationGasLimit
    : own + paymasterVerificationGasLimit + paymasterPostOpGasLimit;
};

/** An operation under the `maxFee` of its send. With `isSigned`, a paymaster signed over its fees. */
export const fitting = <A extends Unsigned>(
  operation: A,
  set: Set,
  maxFee: bigint | undefined,
  entryPoint: EntryPoint,
  isSigned = false,
): Effect.Effect<A, SignerError | Transport.Error, Transport.Transport> =>
  maxFee === undefined
    ? Effect.succeed(operation)
    : Effect.gen(function* () {
        const gas = gasOf(operation, entryPoint);
        const { maxFeePerGas, maxPriorityFeePerGas } = operation;
        const fees = { gas, maxFeePerGas, maxPriorityFeePerGas };
        const mark = yield* Marking;
        const [fits] = yield* fitted([fees], [set], baseFee, maxFee, mark, isSigned);
        return {
          ...operation,
          maxFeePerGas: fits!.maxFeePerGas,
          maxPriorityFeePerGas: fits!.maxPriorityFeePerGas,
        };
      });
