import { Result } from "effect";
import { Address, Amount } from "@ethect/core";
import {
  amountText,
  NOBODY,
  type Payment,
  type Token,
  tokenOf,
  tokens,
  totals,
} from "./payments.ts";

/** A transaction takes 16.7 million gas at most: 200 payments in USDC are below it. */
const MOST = 200;

/** What was found of a name of ENS. */
export type Found =
  | { readonly status: "looking" }
  | { readonly status: "found"; readonly address: Address.Address }
  | { readonly status: "problem"; readonly problem: string };

/** A line as it was typed, and what is wrong with it. */
export interface Line {
  /** Its place in the text, from 1. */
  readonly number: number;
  readonly who: string;
  readonly address?: Address.Address;
  /** To look up. */
  readonly name?: string;
  readonly token: Token;
  readonly amount?: bigint;
  readonly note: string;
  readonly problem?: string;
}

/** The fields of a line of a CSV. A spreadsheet gives tabs, and some countries write `;`. */
const fields = (line: string): ReadonlyArray<string> => {
  const [, separator = ","] = /^[^\t;,]*([\t;,])/.exec(line) ?? [];
  // A field in quotes may hold the separator, and a quote written twice.
  const field = new RegExp(`(\\s*"(?:[^"]|"")*"\\s*|[^${separator}]*)(${separator}|$)`, "y");
  const found: Array<string> = [];
  for (let end = false; !end;) {
    const [, text = "", next] = field.exec(line) ?? [];
    found.push(text);
    end = next !== separator;
  }
  return found;
};
const unquoted = (field: string) => {
  const text = field.trim();
  return /^".*"$/s.test(text) ? text.slice(1, -1).replaceAll('""', '"') : text;
};

const recipient = (who: string): Pick<Line, "address" | "name" | "problem"> => {
  // Safe{Wallet} copies an address with its chain before it.
  const [, prefix, rest] = /^(\w+):(0x.*)$/i.exec(who) ?? [];
  if (prefix && prefix !== "eth")
    return { problem: `This is an address of another chain, ${prefix}` };
  const text = rest ?? who;
  if (text === "") return { problem: "Who is paid is missing" };
  if (!/^0x/i.test(text)) {
    return text.includes(".")
      ? { name: text }
      : { problem: "This is neither an address nor a name, such as ada.eth" };
  }
  return Result.match(Address.makeResult(text), {
    onSuccess: (address) => ({ address }),
    onFailure: () => ({
      problem: /^0x[0-9a-f]{40}$/i.test(text)
        ? "A letter of this address is wrong. Copy it again"
        : /^0x[0-9a-f]*$/i.test(text)
          ? `An address has 40 characters after 0x, and this one has ${text.length - 2}`
          : "This address has a character that no address has",
    }),
  });
};

const amountOf = (typed: string, chosen: Token): Pick<Line, "token" | "amount" | "problem"> => {
  const [, digits = typed, symbol] = /^(.*?)\s*([a-z]{2,})$/i.exec(typed) ?? [];
  const token =
    symbol === undefined ? chosen : tokens.find((token) => token.symbol === symbol.toUpperCase());
  if (token === undefined) {
    return { token: chosen, problem: `This page pays in USDC and in ETH, not in ${symbol}` };
  }
  return Result.match(Amount.parseResult(digits, token.decimals), {
    onSuccess: (amount) =>
      amount > 0n ? { token, amount } : { token, problem: "This pays nothing" },
    onFailure: ({ reason }) => ({
      token,
      problem:
        reason === "TooManyDecimals"
          ? `${token.symbol} has ${token.decimals} decimals at most`
          : reason === "Empty"
            ? "The amount is missing"
            : reason === "Negative"
              ? "An amount cannot be negative"
              : `“${typed}” is no amount. Write 1250.5, with no comma`,
    }),
  });
};

/** Reads what was pasted. An amount that names no token is in the one that was chosen. */
export const read = (text: string, chosen: Token): ReadonlyArray<Line> =>
  text
    .split(/\r?\n/)
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => line.trim() !== "")
    // The titles of the columns.
    .filter(
      ({ line }, index) => index > 0 || !/^"?(address|recipient|name|to)"?\s*[\t;,]/i.test(line),
    )
    .map(({ line, number }) => {
      const [first = "", second = "", ...rest] = fields(line);
      const who = unquoted(first);
      const { problem: whoProblem, ...found } = recipient(who);
      const { problem: amountProblem, ...paid } = amountOf(unquoted(second), chosen);
      // `1,500` and `1,50` were cut in two by the comma: the rest of an amount looks like a note.
      const isCut = /^\d+(\.\d+)?$/.test(rest[0] ?? "") && /^\s*\d+$/.test(second);
      const cut = isCut
        ? `Is the amount ${second.trim()},${rest[0]}? Write it with no comma, or the note in quotes`
        : undefined;
      const problem = whoProblem ?? cut ?? amountProblem;
      return {
        number,
        who,
        ...found,
        ...paid,
        note: rest.length === 1 ? unquoted(rest[0]!) : rest.join(",").trim(),
        ...(problem !== undefined && { problem }),
      };
    });

/** A line once its name is looked up and the other lines are read. */
export interface Checked extends Line {
  readonly state: "right" | "looking" | "wrong";
}

export interface CheckedList {
  readonly lines: ReadonlyArray<Checked>;
  /** What is wrong with the whole of it. */
  readonly problems: ReadonlyArray<string>;
  /** The payments of the lines that are right. */
  readonly payments: ReadonlyArray<Payment>;
  readonly isReady: boolean;
}

/** What an account holds, in units. Ether is under `ETH`. */
export type Held = Readonly<Record<string, bigint>>;

const withAddress = (line: Line, found: ReadonlyMap<string, Found>): Checked => {
  if (line.problem !== undefined) return { ...line, state: "wrong" };
  if (line.name === undefined) return { ...line, state: "right" };
  const looked = found.get(line.name) ?? { status: "looking" };
  switch (looked.status) {
    case "looking":
      return { ...line, state: "looking" };
    case "found":
      return { ...line, state: "right", address: looked.address };
    case "problem":
      return { ...line, state: "wrong", problem: looked.problem };
  }
};

/** Checks the lines together, for the account that pays them. */
export const check = (
  lines: ReadonlyArray<Line>,
  found: ReadonlyMap<string, Found>,
  payer: Address.Address,
  held: Held | undefined,
): CheckedList => {
  const seen = new Map<string, number>();
  const checked = lines.map((line): Checked => {
    const known = withAddress(line, found);
    const { address, amount, note, number, token } = known;
    if (known.state !== "right" || address === undefined) return known;
    const wrong = (problem: string): Checked => ({ ...known, state: "wrong", problem });
    if (address === payer) return wrong("This is the account that pays");
    if (address === Address.zero || address === NOBODY)
      return wrong("This address is nobody's: what it gets is lost");
    if (tokens.some((token) => token.address === address)) {
      return wrong("This is the contract of a token: what it gets is lost");
    }
    const same = `${address} ${token.symbol} ${amount} ${note}`;
    const first = seen.get(same);
    seen.set(same, first ?? number);
    return first === undefined
      ? known
      : wrong(`The same as line ${first}. If both are right, give them two notes`);
  });

  const payments = checked.flatMap(({ address, amount, note, state, token }): Array<Payment> =>
    state === "right" && address !== undefined && amount !== undefined
      ? [{ to: address, amount, note, ...(token.address && { token: token.address }) }]
      : [],
  );
  const problems = [
    ...(lines.length > MOST
      ? [`This list has ${lines.length} payments. ${MOST} at most go in one`]
      : []),
    ...(held === undefined
      ? []
      : totals(payments)
          .filter(({ token, units }) => units > held[token.symbol]!)
          .map(
            ({ token, units }) =>
              `The list pays ${amountText(units, token)}, and there is ${amountText(held[token.symbol]!, token)}`,
          )),
  ];
  const isReady =
    payments.length > 0 &&
    payments.length === lines.length &&
    problems.length === 0 &&
    held !== undefined;
  return { lines: checked, problems, payments, isReady };
};

/** A list as text, to change it. */
export const textOf = (payments: ReadonlyArray<Payment>) =>
  payments
    .map((payment) => {
      const { to, amount, note } = payment;
      const { decimals, symbol } = tokenOf(payment);
      const quoted = /[",]/.test(note) ? `"${note.replaceAll('"', '""')}"` : note;
      const paid = `${Address.checksum(to)}, ${Amount.format(amount, decimals)} ${symbol}`;
      return note === "" ? paid : `${paid}, ${quoted}`;
    })
    .join("\n");
