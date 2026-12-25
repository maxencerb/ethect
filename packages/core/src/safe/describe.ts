/**
 * What a transaction does, for whoever is about to sign it: each of its calls, in the words of the
 * contract it goes to, then what the Safe pays beside them.
 *
 * ```text
 * a call         the contract   one of those given that is at the address of the call, or the Safe
 *                the function   the one whose selector the calldata starts with
 *                the arguments  decoded, then encoded again: a name is said only when the bytes are
 *                               the same
 *                an amount      of a transfer or an approval of a token the program told of: its units,
 *                               then the same with its decimals and its symbol
 * a delegatecall                never has a name
 * an empty call to the Safe     cancels: it only uses the nonce, which another transaction may want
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
import * as Amount from "../primitives/Amount.ts";
import type * as Hex from "../primitives/Hex.ts";
import { Contract } from "./contract.ts";
import { ether, refundOf } from "./refund.ts";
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

/** The name of a token that cannot pass for another part of the line. */
const SYMBOL = /^[\p{L}\p{N}\p{Sc}._-]+$/u;

const HEX = /^0x[\da-f]*$/i;

/**
 * An argument, as a person reads it. A text of somebody else stays between its quotes, on its line.
 */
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

/** What an approval without an end is of. */
const ENDLESS = 2n ** 256n - 1n;

/** The functions of a token whose last argument is an amount of it. */
const APPROVE = "0x095ea7b3";
const MOVES = new Set(["0xa9059cbb", "0x23b872dd", APPROVE]);

/** Units of a token as a person reads them, when the program told of the token. */
const reader =
  (tokens: ReadonlyArray<Safe.Token>) =>
  (at: Address.Address, units: bigint, isApproval = false): string | undefined => {
    const token = tokens.find(({ address }) => address === at);
    if (token === undefined) return undefined;
    const amount = Amount.format(units, token.decimals);
    if (Number.isNaN(Number(amount))) return undefined;
    const symbol = SYMBOL.test(token.symbol) ? token.symbol : said(token.symbol);
    return `${isApproval && units === ENDLESS ? "unlimited" : amount} ${symbol}`;
  };

const textOf = (
  { to, value, data, operation }: Safe.Action,
  known?: { readonly name: string; readonly args: ReadonlyArray<unknown> },
  read?: ReturnType<typeof reader>,
): string => {
  const at = Address.checksum(to);
  if (operation === "delegatecall") {
    // the code runs with no value of its own: what the owners sign says one all the same
    const named = value === 0n ? "" : ` It names ${ether(value)}, which is not sent.`;
    return `DANGER: the code of ${at} runs as the Safe itself, and can take all it has.${named} Its data: ${data}`;
  }
  const paid = value === 0n ? "" : `, with ${ether(value)}`;
  if (known !== undefined) {
    const selector = data.slice(0, 10);
    const units = known.args.at(-1);
    const amount =
      MOVES.has(selector) && typeof units === "bigint"
        ? read?.(to, units, selector === APPROVE)
        : undefined;
    const args = known.args.map(said).join(", ");
    const named = amount === undefined ? args : `${args} = ${amount}`;
    return `${known.name.split("(")[0]}(${named}) on ${at}${paid}`;
  }
  if (data !== "0x") return `UNKNOWN call to ${at}${paid}. Its data: ${data}`;
  return value === 0n ? `An empty call to ${at}` : `${ether(value)} to ${at}`;
};

/** What a transaction does: its calls in their order, then its refund. */
export const describe = (
  { safe, calls, fields }: Pick<Safe.Transaction, "safe" | "calls" | "fields">,
  contracts: ReadonlyArray<object> = [],
  options: { readonly tokens?: ReadonlyArray<Safe.Token> } = {},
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
  const [first, ...more] = calls;
  const isEmpty =
    more.length === 0 &&
    first?.to === safe &&
    first.data === "0x" &&
    first.value === 0n &&
    first.operation !== "delegatecall";
  const read = reader(options.tokens ?? []);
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
        const text = textOf(call, { name, args }, read);
        return { ...call, _tag: "Call" as const, text, name, args };
      }
    }
    const text = isEmpty
      ? `Cancels what else has the number ${fields.nonce}: an empty call of the Safe to itself`
      : textOf(call);
    return { ...call, _tag: "Call" as const, text };
  });
  const refund = refundOf(fields, read);
  return refund === undefined ? called : [...called, refund];
};
