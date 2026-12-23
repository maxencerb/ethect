import { BigDecimal } from "effect";
import { Address } from "@ethect/core";
import type { Shown } from "./page.ts";
import type { Account, Holding } from "./portfolio.ts";

/** Units to text: four digits after the point at most, never rounded up. */
const amount = ({ units, decimals }: Holding) =>
  decimals === undefined
    ? `${units} units`
    : BigDecimal.format(
        BigDecimal.round(BigDecimal.make(units, decimals), { scale: 4, mode: "floor" }),
      );

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

const valueOf = ({ units, decimals, symbol }: Holding, prices: Shown["prices"]) => {
  const price = prices?.[symbol];
  if (price === undefined || decimals === undefined) return undefined;
  return BigDecimal.toNumberUnsafe(BigDecimal.make(units, decimals)) * price;
};

export function App({ typed, shown }: { typed: ReadonlyArray<string>; shown: Shown }) {
  const { accounts, chains } = shown.portfolio;
  return (
    <main>
      <h1>Portfolio</h1>
      <form>
        <input
          name="of"
          aria-label="Addresses or names"
          placeholder="alice.eth, 0x…"
          defaultValue={typed.join(", ")}
        />
        <button>Show</button>
      </form>
      {accounts.length === 0 && (
        <p>Type one or several addresses or ENS names to see what they hold on every chain.</p>
      )}
      {accounts.length > 0 && !shown.prices && (
        <p role="alert">Prices cannot be had now. Amounts are shown without their value.</p>
      )}
      {chains.map(
        ({ id, name, problem, silent }) =>
          (problem ?? silent.length > 0) && (
            <p key={id} role="alert">
              {problem ?? `On ${name}, ${silent.join(", ")} did not answer.`}
            </p>
          ),
      )}
      {accounts.map((account) => (
        <Holdings key={account.typed} account={account} shown={shown} />
      ))}
    </main>
  );
}

function Holdings({ account, shown }: { account: Account; shown: Shown }) {
  const title = account.name ?? account.typed;
  if (!account.address) {
    return (
      <section aria-label={title}>
        <h2>{title}</h2>
        <p>{account.problem}</p>
      </section>
    );
  }
  const rows = shown.portfolio.chains.flatMap(({ name, holdings }) =>
    holdings
      .filter(({ owner }) => owner === account.address)
      .map((holding) => ({ holding, chain: name, value: valueOf(holding, shown.prices) })),
  );
  const total = rows.reduce((sum, { value }) => sum + (value ?? 0), 0);
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      <p className="address">{Address.checksum(account.address)}</p>
      {rows.length === 0 ? (
        <p>Nothing on the chains that answered.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Token</th>
              <th>Chain</th>
              <th>Amount</th>
              <th>Value</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ holding, chain, value }) => (
              <tr key={`${chain} ${holding.token ?? "ether"}`}>
                <td>{holding.symbol}</td>
                <td>{chain}</td>
                <td>{amount(holding)}</td>
                <td>{value === undefined ? "–" : dollars.format(value)}</td>
              </tr>
            ))}
          </tbody>
          {shown.prices && (
            <tfoot>
              <tr>
                <th colSpan={3}>Total</th>
                <td>{dollars.format(total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      )}
    </section>
  );
}
