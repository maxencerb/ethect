/**
 * What a transaction does, for whoever is about to sign it: each of its calls, in the words of the
 * contract it goes to, then what the Safe pays beside them.
 *
 * ```text
 * a call         the contract   one of those given that is at the address of the call, or the Safe
 *                the function   the one whose selector the calldata starts with
 *                the arguments  decoded, then encoded again: a name is said only when the bytes are
 *                               the same
 * a delegatecall                never has a name
 * a refund       gasPrice > 0   the Safe pays (gas used + baseGas) * gasPrice, whether its calls
 *                               succeed or fail. They have safeTxGas then, and no more
 * ```
 */
import { Result } from "effect";
import { decodeParameters } from "../abi/codec/parameters.ts";
import type * as Fn from "../contract/Fn.ts";
import { placement } from "../contract/internal/contract.ts";
import { encodeInput, TypeId } from "../contract/internal/function.ts";
import * as Bytes from "../crypto/bytes.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { Contract } from "./contract.ts";
import type * as Safe from "./Safe.ts";

/** The arguments of a call to a function, when its bytes are what the function writes for them. */
const argsOf = (fn: Fn.Any, data: Hex.Hex): ReadonlyArray<unknown> | undefined => {
  if (!data.startsWith(fn.selector)) return undefined;
  return Result.getOrUndefined(
    // a function of a type of your own may throw: such a call has no name
    Result.flatMap(
      Result.try(() => {
        const args = Result.getOrUndefined(
          decodeParameters(fn[TypeId].inputs, Bytes.fromDigits(data, 10)),
        );
        const again = args && Result.getOrUndefined(encodeInput(fn, args));
        return again === data ? args : undefined;
      }),
      (args) => (args === undefined ? Result.fail(undefined) : Result.succeed(args)),
    ),
  );
};

// --- in words -------------------------------------------------------------------

/** What ends a line, commands a terminal, or turns the text around it. */
const COMMANDS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const HEX = /^0x[\da-f]*$/i;

/** An argument, as a person reads it. A text of somebody else stays between its quotes, on its line. */
const said = (value: unknown): string => {
  if (typeof value === "string" && HEX.test(value)) {
    return value.length === 42 ? Address.checksum(value as Address.Address) : value;
  }
  if (typeof value === "string") {
    return JSON.stringify(value).replace(
      COMMANDS,
      (character) => `<${character.codePointAt(0)!.toString(16)}>`,
    );
  }
  if (Array.isArray(value)) return `[${value.map(said).join(", ")}]`;
  if (typeof value !== "object" || value === null) return String(value);
  const fields = Object.entries(value).map(([name, field]) => `${name}: ${said(field)}`);
  return `{ ${fields.join(", ")} }`;
};

const WEI = 10n ** 18n;

/** An amount of the coin of the chain. */
const ether = (wei: bigint): string => {
  const part = (wei % WEI).toString().padStart(18, "0").replace(/0+$/, "");
  return `${wei / WEI}${part && `.${part}`} ether`;
};

const textOf = (
  { to, value, data, operation }: Safe.Action,
  known?: { readonly name: string; readonly args: ReadonlyArray<unknown> },
): string => {
  const at = Address.checksum(to);
  if (operation === "delegatecall") {
    return `DANGER: the code of ${at} runs as the Safe itself, and can take all it has. Its data: ${data}`;
  }
  const paid = value === 0n ? "" : `, with ${ether(value)}`;
  if (known !== undefined) {
    return `${known.name.split("(")[0]}(${known.args.map(said).join(", ")}) on ${at}${paid}`;
  }
  if (data !== "0x") return `UNKNOWN call to ${at}${paid}. Its data: ${data}`;
  return value === 0n ? `An empty call to ${at}` : `${ether(value)} to ${at}`;
};

// --- the refund -----------------------------------------------------------------

/**
 * More gas than it takes to make the call of a transaction, whatever that call does: an account not
 * read before, one that is not there yet, a value. It is a part of what is paid back.
 */
const CALLING = 100_000n;

/** What the Safe pays beside its calls, at most. */
const refundOf = ({
  baseGas,
  gasPrice,
  gasToken,
  refundReceiver,
  safeTxGas,
}: Safe.Fields): ReadonlyArray<Safe.Refund> => {
  if (gasPrice === 0n) return [];
  const atMost = (safeTxGas + baseGas + CALLING) * gasPrice;
  const isCoin = gasToken === Address.zero;
  const isWhoever = refundReceiver === Address.zero;
  const amount = isCoin
    ? ether(atMost)
    : `${atMost} units of the token ${Address.checksum(gasToken)}`;
  const receiver = isWhoever ? "whoever executes this" : Address.checksum(refundReceiver);
  return [
    {
      _tag: "Refund",
      text: `REFUND: the Safe also pays ${receiver}, up to ${amount}`,
      atMost,
      ...(!isCoin && { token: gasToken }),
      ...(!isWhoever && { to: refundReceiver }),
    },
  ];
};

/** What a transaction does: its calls in their order, then its refund. */
export const describe = (
  { safe, calls, fields }: Pick<Safe.Transaction, "safe" | "calls" | "fields">,
  contracts: ReadonlyArray<object> = [],
): ReadonlyArray<
  | (Safe.Action & {
      readonly _tag: "Call" | "Delegatecall";
      readonly text: string;
      readonly name?: string;
      readonly args?: ReadonlyArray<unknown>;
    })
  | Safe.Refund
> => {
  const known = [...contracts, Contract(safe)].map(placement);
  const called = calls.map((call) => {
    // code run as the Safe is no call of a contract at its address, whatever its data looks like
    if (call.operation === "delegatecall") {
      return { ...call, _tag: "Delegatecall" as const, text: textOf(call) };
    }
    for (const { at, functions } of known) {
      if (at !== call.to) continue;
      for (const [name, fn] of functions) {
        const args = argsOf(fn, call.data);
        if (args === undefined) continue;
        return { ...call, _tag: "Call" as const, text: textOf(call, { name, args }), name, args };
      }
    }
    return { ...call, _tag: "Call" as const, text: textOf(call) };
  });
  return [...called, ...refundOf(fields)];
};
