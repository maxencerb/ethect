/**
 * What a transaction that a node refused becomes: the same failure for a wallet and for a key,
 * whichever client refused it.
 *
 * | The node says                                          | `SignerError`            |
 * | ------------------------------------------------------ | ------------------------ |
 * | the account cannot pay                                 | `InsufficientFunds`      |
 * | the fee is too low                                     | `FeeTooLow`              |
 * | the gas limit is too low                               | `GasTooLow`              |
 * | it has this transaction                                | `AlreadyKnown`           |
 * | another one is at the nonce, and this one pays no more | `ReplacementUnderpriced` |
 */
import type { RpcError } from "../errors/RpcError.ts";
import { SignerError } from "./errors.ts";
import * as Refusals from "./refusals.ts";

/**
 * A nonce that is used or too high, or a node that says to wait, is the signer's to read, or stays
 * the answer of the node.
 */
type Said = Exclude<Refusals.Refusal, "nonceTooLow" | "nonceTooHigh" | "busy">;

const said: Readonly<Record<Said, readonly [SignerError["reason"], string]>> = {
  insufficientFunds: [{ _tag: "InsufficientFunds" }, "The account cannot pay for the transaction"],
  feeTooLow: [{ _tag: "FeeTooLow" }, "The fee of the transaction is below what the network takes"],
  gasTooLow: [{ _tag: "GasTooLow" }, "The gas limit of the transaction is too low for it to start"],
  alreadyKnown: [{ _tag: "AlreadyKnown" }, "The network says it has this transaction"],
  replacementUnderpriced: [
    { _tag: "ReplacementUnderpriced" },
    "Another transaction waits at this nonce, and this one does not pay enough more to replace it",
  ],
};

const isSaid = (refusal: Refusals.Refusal): refusal is Said => Object.hasOwn(said, refusal);

/** Why a transaction was not taken, or `undefined` when the answer does not say it. */
export const unsent = (error: RpcError): SignerError | undefined => {
  const refusal = Refusals.of(error);
  if (refusal === undefined || !isSaid(refusal)) return undefined;
  const [reason, message] = said[refusal];
  return new SignerError({ reason, message: `${message}: ${error.message}`, cause: error });
};

/**
 * A failure of a send, said as {@link unsent} says it when it is a node's refusal, and as it was
 * otherwise.
 */
export const explained = <E extends { readonly _tag: string }>(error: E): E | SignerError =>
  (error._tag === "RpcError" ? unsent(error as unknown as RpcError) : undefined) ?? error;
