/** What a Safe pays beside the calls of a transaction, to whoever executes it or to an address. */
import { Effect } from "effect";
import { SafeError } from "../internal/safeError.ts";
import * as Address from "../primitives/Address.ts";
import type * as Safe from "./Safe.ts";

const WEI = 10n ** 18n;

/** An amount of the coin of the chain, as a person reads it. */
export const ether = (wei: bigint): string => {
  const part = (wei % WEI).toString().padStart(18, "0").replace(/0+$/, "");
  return `${wei / WEI}${part && `.${part}`} ether`;
};

/**
 * More gas than it takes to make the call of a transaction, whatever that call does. It is a part
 * of what is paid back, and "at most" is a promise. The most expensive call there is, since the
 * Glamsterdam fork:
 *
 * ```text
 * to an account that is not there yet   183,600   its state (EIP-8037). 25,000 before the fork
 * that was not read before                3,000   and as much for the code a key delegates to
 * with a value                           11,300   2,300 of them for what it runs (EIP-8038)
 * ```
 *
 * That is under 200,000. The rest is for a fork that raises one of them: look at it again then.
 */
const CALLING = 250_000n;

/**
 * What the Safe pays beside its calls, at most. The calls of a transaction with a `gasPrice` have
 * `safeTxGas` and no more, so the gas that is paid back has a bound.
 */
export const refundOf = (
  { baseGas, gasPrice, gasToken, refundReceiver, safeTxGas }: Safe.Fields,
  /** The units of a token as a person reads them, when the token is known. */
  read?: (token: Address.Address, units: bigint) => string | undefined,
): Safe.Refund | undefined => {
  if (gasPrice === 0n) return undefined;
  const atMost = (safeTxGas + baseGas + CALLING) * gasPrice;
  const isCoin = gasToken === Address.zero;
  const isWhoever = refundReceiver === Address.zero;
  const named = isCoin ? undefined : read?.(gasToken, atMost);
  const amount = isCoin
    ? ether(atMost)
    : `${atMost} units of the token ${Address.checksum(gasToken)}${named === undefined ? "" : ` = ${named}`}`;
  const receiver = isWhoever ? "whoever executes this" : Address.checksum(refundReceiver);
  return {
    _tag: "Refund",
    text: `REFUND: the Safe also pays ${receiver}, up to ${amount}`,
    atMost,
    ...(!isCoin && { token: gasToken }),
    ...(!isWhoever && { to: refundReceiver }),
  };
};

/**
 * An approval is given to a transaction without a refund, or when the refund was said to be right.
 */
export const agreed = (
  { fields, safeTxHash }: Pick<Safe.Transaction, "fields" | "safeTxHash">,
  allowed: boolean | undefined,
): Effect.Effect<void, SafeError> => {
  const refund = allowed === true ? undefined : refundOf(fields);
  return refund === undefined
    ? Effect.void
    : Effect.fail(
        new SafeError({
          reason: { _tag: "Refund" },
          message: `The transaction ${safeTxHash} is not approved. ${refund.text}. If you expected it, say so with refund: true`,
        }),
      );
};
