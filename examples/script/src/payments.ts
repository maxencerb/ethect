import { Effect, Option, Schema } from "effect";
import { Address, Amount, Call, Erc20 } from "@ethect/core";
import { Ens } from "@ethect/core/ens";
import { type Row, Wrong } from "./file.ts";

/** A line of the file, once the chain was asked who and what it names. */
export const Payment = Schema.Struct({
  line: Schema.Number,
  /** As it was written: `alice.eth`, or an address. */
  name: Schema.String,
  to: Address.wireSchema,
  /** In the smallest unit of the token. */
  units: Schema.BigIntFromString,
  /** As it was written: `1250.50`. */
  amount: Schema.String,
  symbol: Schema.String,
  decimals: Schema.Number,
  /** Absent for ether. */
  token: Schema.optionalKey(Address.wireSchema),
});
export type Payment = typeof Payment.Type;

/** The tokens a file can call by their symbol. Any other is written as its address. */
const TOKENS = new Map([
  ["USDC", Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")],
  ["USDT", Address.makeUnsafe("0xdAC17F958D2ee523a2206206994597C13D831ec7")],
  ["WETH", Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2")],
]);

/** The node said nothing of what was asked: the file is not at fault. */
const isOutage = ({ _tag }: { readonly _tag: string }) =>
  _tag === "TransportError" || _tag === "RpcError";

/** An address, or the one a name points to. */
const readRecipient = Effect.fnUntraced(function* (typed: string) {
  if (/^0x/i.test(typed)) return yield* Address.make(typed);
  // a name is sent to the node as it is written, and a private key without its 0x is no name
  if (!typed.includes(".")) {
    return yield* new Wrong({ problems: ["it is neither an address nor a name, such as ada.eth"] });
  }
  const found = yield* Ens.address(typed);
  if (Option.isNone(found)) return yield* new Wrong({ problems: ["the name has no address"] });
  return found.value;
});

const readToken = Effect.fnUntraced(function* (typed: string) {
  if (typed.toUpperCase() === "ETH") return { symbol: "ETH", decimals: 18 };
  const token = TOKENS.get(typed.toUpperCase());
  if (token === undefined && !/^0x/i.test(typed)) {
    const known = ["ETH", ...TOKENS.keys()].join(", ");
    return yield* new Wrong({ problems: [`it is none of ${known}: write its address`] });
  }
  const address = token ?? (yield* Address.make(typed));
  const { symbol, decimals } = yield* Call.all({
    symbol: Erc20(address).symbol(),
    decimals: Erc20(address).decimals(),
  }).pipe(
    Effect.catchIf(
      (error) => !isOutage(error),
      () => new Wrong({ problems: ["there is no token at this address"] }),
    ),
  );
  // the contract chose its symbol: nothing of it may move the cursor of the terminal
  return { token: address, symbol: symbol.replace(/[^ -~]/g, "?"), decimals };
});

/** Who and what each line names, or all that is wrong with them. */
export const readPayments = Effect.fnUntraced(function* (rows: ReadonlyArray<Row>) {
  const problems: Array<string> = [];
  const payments = yield* Effect.forEach(
    rows,
    ({ line, ...row }) => {
      /** Notes what is wrong with a cell. */
      const cell = <A, E extends { readonly _tag: string; readonly message: string }, R>(
        typed: string,
        read: Effect.Effect<A, E, R>,
      ) =>
        Effect.catchIf(
          read,
          (error) => !isOutage(error),
          (error) => {
            const { _tag, message } = error;
            // what is longer than an address, or no amount, can be a private key: it is not shown
            const isKept = _tag === "AmountError" || typed.length > 42 || message.includes(typed);
            problems.push(`line ${line}: ${isKept ? message : `${typed}: ${message}`}`);
            return Effect.undefined;
          },
        );
      return Effect.gen(function* () {
        const [to, token] = yield* Effect.all(
          [cell(row.to, readRecipient(row.to)), cell(row.token, readToken(row.token))],
          { concurrency: "unbounded" },
        );
        const units = yield* cell(row.amount, Amount.parse(row.amount, token?.decimals ?? 18));
        if (units === 0n) problems.push(`line ${line}: the amount is 0`);
        if (to === Address.zero) problems.push(`line ${line}: this address is nobody's`);
        if (to && token && "token" in token && to === token.token) {
          problems.push(
            `line ${line}: this pays the contract of the token, which keeps it for good`,
          );
        }
        if (to === undefined || token === undefined || units === undefined) return [];
        return [{ line, name: row.to, to, amount: row.amount, units, ...token }];
      });
    },
    { concurrency: "unbounded" },
  );
  if (problems.length > 0) {
    return yield* new Wrong({
      problems: problems.toSorted(new Intl.Collator("en", { numeric: true }).compare),
    });
  }
  return payments.flat() satisfies ReadonlyArray<Payment>;
});

/** The call that pays a line. */
export const callOf = ({ token, to, units }: Payment) =>
  token === undefined ? { to, value: units } : Erc20(token).transfer(to, units);

/** `alice.eth 0x7099…`, or the address alone. */
export const whoIs = ({ name, to }: Payment) =>
  /^0x/i.test(name) ? Address.checksum(to) : `${name} ${Address.checksum(to)}`;
