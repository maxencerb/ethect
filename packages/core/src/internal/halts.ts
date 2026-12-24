/**
 * A call that failed without reverting: it met an invalid opcode, or ran out of gas. The `assert` of
 * Solidity before 0.8 is an invalid opcode, and USDT has it: a transfer above the balance takes all
 * the gas there is, and returns nothing. A node answers with an error of its own, in words.
 */
import type { RpcError } from "../errors/RpcError.ts";
import type * as Hex from "../primitives/Hex.ts";
import type { Error } from "../transport/service.ts";

/** The words of a sender that cannot pay, for its gas or its value: nothing was run. */
export const cannotPay = ({ message }: Error): boolean =>
  /insufficient funds|OutOfFunds/i.test(message);

/**
 * Whether a run failed and did not revert. reth and anvil say "EVM error" before most of their
 * words, Besu a sentence of its own, and Geth's words are those of the other clients.
 * `eth_simulateV1` has a code for it.
 */
export const halts = (error: RpcError): boolean =>
  error.reason._tag !== "ExecutionReverted" &&
  !cannotPay(error) &&
  (error.reason._tag === "ExecutionError" ||
    /^EVM error|out of gas|gas uint64 overflow|invalid (opcode|jump|code:)|stack (underflow|overflow|limit)|return data out of bounds|code size|not be completed due to an exception/i.test(
      error.message,
    ));

/** The words of a run that had too little gas: with more, it may succeed. */
export const isOutOfGas = ({ message }: { readonly message: string }): boolean =>
  /out ?of ?gas/i.test(message);

/** How a call failed. */
export interface Failure {
  /** What it reverted with, as the node gave it. */
  readonly data: Hex.Hex | undefined;
  /** What the node said of one that did not revert. */
  readonly cause?: RpcError;
}

/** How a call failed that a node was asked to run. Nothing when the node did not run it. */
export const failureOf = (error: RpcError): Failure | undefined => {
  if (error.reason._tag === "ExecutionReverted") return { data: error.reason.data };
  return halts(error) ? { data: undefined, cause: error } : undefined;
};

/**
 * How a call failed that a node was asked to measure. Nothing when it ran out of gas: it has what the
 * account can pay, and with more it may succeed.
 */
export const unmeasured = (error: RpcError): Failure | undefined => {
  const failure = failureOf(error);
  return failure?.cause !== undefined && isOutOfGas(error) ? undefined : failure;
};
