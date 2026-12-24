/**
 * What a transaction that a node refused becomes: the same failure for a wallet and for a key,
 * whichever client refused it.
 *
 * | The node says                                         | `SignerError`                |
 * | ----------------------------------------------------- | ---------------------------- |
 * | the account cannot pay                                | `"InsufficientFunds"`        |
 * | the fee is too low                                    | `"FeeTooLow"`                |
 * | the gas limit is too low                              | `"GasTooLow"`                |
 * | it has this transaction                               | `"AlreadyKnown"`             |
 * | another one is at the nonce, and this one pays no more | `"ReplacementUnderpriced"`   |
 */
import type { RpcError } from "../errors/RpcError.ts";
import { SignerError } from "./errors.ts";
import * as Refusals from "./refusals.ts";

const said: Partial<Record<Refusals.Refusal, readonly [SignerError["reason"], string]>> = {
  insufficientFunds: ["InsufficientFunds", "The account cannot pay for the transaction"],
  feeTooLow: ["FeeTooLow", "The fee of the transaction is below what the network takes"],
  gasTooLow: ["GasTooLow", "The gas limit of the transaction is too low for it to start"],
  alreadyKnown: ["AlreadyKnown", "The network already has this transaction"],
  replacementUnderpriced: [
    "ReplacementUnderpriced",
    "Another transaction waits at this nonce, and this one does not pay enough more to replace it",
  ],
};

/** Why a transaction was not taken, or `undefined` when the answer does not say it. */
export const unsent = (error: RpcError): SignerError | undefined => {
  const row = said[Refusals.of(error) ?? "nonceTooLow"];
  return (
    row && new SignerError({ reason: row[0], message: `${row[1]}: ${error.message}`, cause: error })
  );
};

/** A failure of a send, said as {@link unsent} says it when it is a node's refusal, and as it was otherwise. */
export const explained = <E extends { readonly _tag: string }>(error: E): E | SignerError =>
  (error._tag === "RpcError" ? unsent(error as unknown as RpcError) : undefined) ?? error;
