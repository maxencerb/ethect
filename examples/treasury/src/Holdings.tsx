import { Address, Call, Erc20 } from "@ethect/core";
import type { Live } from "./live.ts";
import type { Held } from "./list.ts";
import { amountText, tokens, USDC } from "./payments.ts";

/** What an account holds of each token of the page. */
export const holdings = (account: Address.Address) =>
  Call.all({ USDC: Erc20(USDC.address!).balanceOf(account), ETH: Call.balance(account) });

export function Holdings(props: { readonly account: Address.Address; readonly live: Live<Held> }) {
  const { account, live } = props;
  return (
    <>
      <p>
        <code>{Address.checksum(account)}</code>
      </p>
      <dl>
        {tokens.map((token) => (
          <div key={token.symbol}>
            <dt>{token.symbol}</dt>
            <dd>{live.value ? amountText(live.value[token.symbol]!, token, 6) : "…"}</dd>
          </div>
        ))}
      </dl>
      {live.offline && <p role="alert">The network does not answer. Trying again…</p>}
    </>
  );
}
