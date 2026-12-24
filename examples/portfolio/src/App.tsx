import { BigDecimal } from "effect";
import { Address, Amount } from "@ethect/core";
import type { Page } from "./page.ts";
import type { Account, Holding } from "./portfolio.ts";
import { priceKey } from "./prices.ts";

/** Four digits after the point, or the first four of a small amount. Never rounded up. */
const short = new Intl.NumberFormat("en", {
  maximumFractionDigits: 4,
  maximumSignificantDigits: 4,
  roundingPriority: "morePrecision",
  roundingMode: "trunc",
});
const amount = ({ units, decimals }: Holding) =>
  decimals === undefined ? `${units} units` : short.format(Amount.format(units, decimals));

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

const valueOf = (chain: number, holding: Holding, prices: Page["prices"]) => {
  const { units, decimals } = holding;
  const price = prices?.[priceKey(chain, holding)];
  if (price === undefined || decimals === undefined) return undefined;
  return BigDecimal.toNumberUnsafe(BigDecimal.make(units, decimals)) * price;
};

export function App({ page, isOld }: { readonly page: Page; readonly isOld: boolean }) {
  const { accounts, chains } = page.portfolio;
  return (
    <main>
      <h1>Portfolio</h1>
      <form>
        <input
          name="of"
          aria-label="Addresses or names"
          placeholder="alice.eth, 0x…"
          defaultValue={page.typed.join(", ")}
        />
        <button>Show</button>
      </form>
      {accounts.length === 0 && (
        <p>Type one or several addresses or ENS names to see what they hold on every chain.</p>
      )}
      {isOld && <p role="alert">The server does not answer. These amounts may be old.</p>}
      {accounts.length > 0 && !page.prices && (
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
        <Holdings key={account.typed} account={account} page={page} />
      ))}
    </main>
  );
}

function Holdings({ account, page }: { account: Account; page: Page }) {
  const title = account.name ?? account.typed;
  if (!account.address) {
    return (
      <section aria-label={title}>
        <h2>{title}</h2>
        <p>{account.problem}</p>
      </section>
    );
  }
  const rows = page.portfolio.chains.flatMap(({ id, name, holdings }) =>
    holdings
      .filter(({ owner }) => owner === account.address)
      .map((holding) => ({ holding, chain: name, value: valueOf(id, holding, page.prices) })),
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
          {page.prices && (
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
