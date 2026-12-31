import { Effect, Schema } from "effect";
import { Address, Amount, type Call, Erc20, Fn, Hex } from "@ethect/core";
import type { Safe } from "@ethect/core/safe";

/** What the page pays in. Ether has no address. */
export interface Token {
  readonly symbol: string;
  readonly decimals: number;
  readonly address?: Address.Address;
}
export const ETHER: Token = { symbol: "ETH", decimals: 18 };
export const USDC: Token = {
  symbol: "USDC",
  decimals: 6,
  address: Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"),
};
export const tokens: ReadonlyArray<Token> = [USDC, ETHER];
/** The token of a payment: ether when it has no address. */
export const tokenOf = ({ token: address }: Pick<Payment, "token">) =>
  tokens.find((token) => token.address === address) ?? ETHER;

/** One line of the list, once it is right. */
export const Payment = Schema.Struct({
  to: Address.schema,
  /** Absent for ether. */
  token: Schema.optionalKey(Address.schema),
  amount: Schema.BigInt,
  note: Schema.String,
});
export type Payment = typeof Payment.Type;

const thousands = new Intl.NumberFormat("en", { maximumFractionDigits: 18 });
/** Units as a person reads them: `1,250.5 USDC`. With `digits`, the rest is cut. */
export const amountText = (units: bigint, { decimals, symbol }: Token, digits = decimals) =>
  `${thousands.format(Amount.format(units, decimals, { digits }))} ${symbol}`;

/** What a list pays of each token. */
export const totals = (payments: ReadonlyArray<Payment>) =>
  tokens
    .map((token) => ({
      token,
      units: payments
        .filter((payment) => payment.token === token.address)
        .reduce((sum, { amount }) => sum + amount, 0n),
    }))
    .filter(({ units }) => units > 0n);
export const totalText = (payments: ReadonlyArray<Payment>) =>
  totals(payments)
    .map(({ token, units }) => amountText(units, token))
    .join(" and ");

export type Calls = ReadonlyArray<Call.Call<unknown, never>>;

/** One call for each payment. */
export const callsOf = (payments: ReadonlyArray<Payment>): Calls =>
  payments.map(({ to, token, amount }) =>
    token === undefined ? { to, value: amount } : Erc20(token).transfer(to, amount),
  );

// --- the notes, in the transaction of a Safe -------------------------------------------------

/** Nobody has the key of it. What is sent there is read, and moves nothing. */
export const NOBODY = Address.makeUnsafe("0x000000000000000000000000000000000000dEaD");
const Notes = Schema.fromJsonString(Schema.Struct({ notes: Schema.Array(Schema.String) }));

/**
 * The payments, then a call that does nothing and carries the notes, when there are any. The next
 * owner reads them from the transaction. So does everyone else.
 */
export const callsWithNotes = (payments: ReadonlyArray<Payment>): Calls => {
  const notes = payments.map(({ note }) => note);
  if (notes.every((note) => note === "")) return callsOf(payments);
  const data = Hex.fromUtf8(Schema.encodeSync(Notes)({ notes }));
  return [...callsOf(payments), { to: NOBODY, data }];
};

/** What is read of a transaction of the Safe. */
interface Queued {
  readonly calls: Safe.Transaction["calls"];
  readonly fields: Pick<Safe.Transaction["fields"], "gasPrice">;
}

/**
 * The payments of a transaction of the Safe. None when it is no list of payments, or does more: any
 * owner can write in the queue, and say that this page asked.
 */
export const paymentsOf = Effect.fnUntraced(function* ({ calls, fields }: Queued) {
  if (fields.gasPrice > 0n) return yield* Effect.fail("it pays for its gas too");
  if (calls.some(({ operation }) => operation === "delegatecall")) {
    return yield* Effect.fail("it runs code as the Safe");
  }
  const last = calls.at(-1);
  const hasNotes = last?.to === NOBODY && last.value === 0n;
  const written = hasNotes ? yield* Hex.toUtf8(last.data) : `{"notes":[]}`;
  const { notes } = yield* Schema.decodeEffect(Notes)(written);
  return yield* Effect.forEach(
    hasNotes ? calls.slice(0, -1) : calls,
    ({ to, value, data }, index): Effect.Effect<Payment, unknown> => {
      const note = notes[index] ?? "";
      if (data === "0x") return Effect.succeed({ to, amount: value, note });
      if (value > 0n || !tokens.some(({ address }) => address === to)) {
        return Effect.fail("another token, or ether with it");
      }
      return Effect.map(Fn.decodeCall([Erc20.transfer], data), ({ args: [payee, amount] }) => ({
        to: payee,
        token: to,
        amount,
        note,
      }));
    },
  );
});
