import { Effect, Option } from "effect";
import { Address, Amount, Call, Delegation, Erc20, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { callOf, type Payment, whoIs } from "./payments.ts";

/** The contract the account runs several payments through, as one transaction. */
export const BATCH = Delegation.simple7702;

/** What delegating adds to the gas of the first batch (EIP-7702). */
const DELEGATING = 25_000n;

interface Total {
  readonly symbol: string;
  readonly decimals: number;
  readonly token?: Address.Address;
  readonly units: bigint;
  readonly held: bigint;
}

/** What each token adds up to, beside what the account has of it. */
const totalsOf = (payer: Address.Address, payments: ReadonlyArray<Payment>) =>
  Effect.forEach(
    Map.groupBy(payments, ({ token }) => token),
    ([token, group]) =>
      Effect.map(
        token === undefined ? Call.balance(payer) : Erc20(token).balanceOf(payer),
        (held): Total => ({
          ...group[0]!,
          units: group.reduce((sum, { units }) => sum + units, 0n),
          held,
        }),
      ),
    { concurrency: "unbounded" },
  );

/** The payments that fail when each is tried alone, and why. */
const failuresOf = (payer: Address.Address, payments: ReadonlyArray<Payment>) =>
  Effect.forEach(
    payments,
    (payment) =>
      Tx.simulate(callOf(payment), { from: payer }).pipe(
        Effect.as([]),
        Effect.catchTag("TxReverted", ({ message }) =>
          Effect.succeed([`line ${payment.line}: ${message}`]),
        ),
      ),
    { concurrency: "unbounded" },
  ).pipe(Effect.map((found) => found.flat()));

/** The gas and the fees of the transaction, to sign it with: what is shown is the most it costs. */
const priceOf = Effect.fnUntraced(function* (
  payer: Address.Address,
  payments: ReadonlyArray<Payment>,
  delegates: boolean,
) {
  const [first, ...others] = payments.map(callOf);
  if (others.length === 0) return yield* Tx.estimate(first!, { from: payer });
  // Until `Tx.estimate` prices the batch of a key: it counts a transaction per call. The one that is
  // sent is measured here: the account calls itself, with the code it is about to have.
  const data = BATCH.encode(
    yield* Effect.forEach([first!, ...others], (call) => Call.encode(call)),
  );
  const batch = { to: payer, data };
  const measured = yield* Eth.estimateGas({ from: payer, ...batch }, "latest", {
    [payer]: { code: Delegation.toCode(BATCH.address) },
  });
  const gas = measured + (delegates ? DELEGATING : 0n);
  return yield* Tx.estimate(batch, { from: payer, fields: { gas: (gas * 6n) / 5n } });
});

/** What the payments would do, and all that would stop them. Nothing is signed. */
export const makePlan = Effect.fnUntraced(function* (
  payer: Address.Address,
  payments: ReadonlyArray<Payment>,
) {
  const { totals, ether, code, delegate } = yield* Effect.all(
    {
      totals: totalsOf(payer, payments),
      ether: Call.balance(payer),
      code: Eth.getCode(BATCH.address, "latest"),
      delegate: Delegation.of(payer),
    },
    { concurrency: "unbounded" },
  );
  const problems: Array<string> = [];
  const notes: Array<string> = [];

  const isBatch = payments.length > 1;
  const delegates = isBatch && Option.isNone(delegate);
  if (isBatch && Option.isSome(delegate) && delegate.value !== BATCH.address) {
    const other = Address.checksum(delegate.value);
    problems.push(`the account runs the code of ${other} already (EIP-7702): it is left as it is`);
  }
  if (isBatch && code === "0x") {
    problems.push(
      `this chain has no contract at ${Address.checksum(BATCH.address)}, to pay all at once`,
    );
  }

  for (const { symbol, decimals, units, held } of totals) {
    if (units <= held) continue;
    problems.push(`${Amount.format(units - held, decimals)} ${symbol} are missing`);
  }
  const isShort = new Set(
    totals.filter(({ units, held }) => units > held).map(({ token }) => token),
  );
  const funded = payments.filter(({ token }) => !isShort.has(token));
  problems.push(...(yield* failuresOf(payer, funded)));

  for (const group of Map.groupBy(payments, ({ to }) => to).values()) {
    if (group.length < 2) continue;
    notes.push(
      `lines ${group.map(({ line }) => line).join(", ")} pay the same: ${whoIs(group[0]!)}`,
    );
  }
  if (payments.some(({ to }) => to === payer)) notes.push("the account pays itself");
  if (delegates) {
    notes.push(
      `the account will run the code of ${Address.checksum(BATCH.address)}, and keep it (EIP-7702)`,
    );
  }

  // A payment that fails cannot be measured with the others.
  const price = problems.length > 0 ? undefined : yield* priceOf(payer, payments, delegates);
  if (price !== undefined) {
    const paid = totals.find(({ token }) => token === undefined)?.units ?? 0n;
    const missing = paid + price.maxFee - ether;
    if (missing > 0n) problems.push(`${Amount.format(missing, 18)} ETH are missing for the gas`);
  }
  return { payer, payments, totals, price, problems, notes };
});
export type Plan = Effect.Success<ReturnType<typeof makePlan>>;

/** The plan as a person reads it. */
export const describe = ({ payer, payments, totals, price, problems, notes }: Plan) => {
  const amounts = payments.map(({ units, decimals, symbol }) => [
    Amount.format(units, decimals),
    symbol,
  ]);
  const width = Math.max(...amounts.map(([amount]) => amount!.length));
  return [
    `From ${Address.checksum(payer)}, in one transaction:`,
    ...payments.map((payment, index) => {
      const [amount, symbol] = amounts[index]!;
      return `  ${amount!.padStart(width)} ${symbol!.padEnd(5)} to ${whoIs(payment)}`;
    }),
    "",
    ...totals.map(({ symbol, decimals, token, units, held }) => {
      const at = token === undefined ? "" : `, the token at ${Address.checksum(token)}`;
      return `Total ${Amount.format(units, decimals)} ${symbol} of the ${Amount.format(held, decimals)} it has${at}`;
    }),
    price === undefined
      ? "Gas   not known, as the payments would fail"
      : `Gas   ${Amount.format(price.maxFee, 18)} ETH at most`,
    ...notes.map((note) => `Note  ${note}`),
    ...problems.map((problem) => `Fails ${problem}`),
  ].join("\n");
};
