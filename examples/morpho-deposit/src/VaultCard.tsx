import { useState } from "react";
import type { Address } from "@ethect/core";
import { start } from "./activity.ts";
import { exact, parse, show } from "./amounts.ts";
import { deposit, withdraw } from "./deposit.ts";
import type { Position, VaultInfo } from "./vaults.ts";

type Props = {
  readonly vault: VaultInfo;
  readonly apy: number | undefined;
  readonly account: Address.Address | undefined;
  readonly position: Position | undefined;
  readonly busy: boolean;
};

/** A rate as a percentage: `0.0533` is `5.33%`. */
const percent = (rate: number) => `${(rate * 100).toFixed(2)}%`;

export function VaultCard({ vault, apy, account, position, busy }: Props) {
  const { name, symbol, decimals, totalAssets } = vault;
  const [action, setAction] = useState<"deposit" | "withdraw">("deposit");
  const [typed, setTyped] = useState("");
  const [isMax, setIsMax] = useState(false);
  const type = (text: string, isMax = false) => {
    setTyped(text);
    setIsMax(isMax);
  };

  const amount = parse(typed, decimals);
  const most = action === "deposit" ? position?.wallet : position?.deposited;
  const problem =
    typed === ""
      ? undefined
      : amount === undefined
        ? `This is not an amount of ${symbol}`
        : most !== undefined && amount > most
          ? `You have ${show(most, decimals)} ${symbol}`
          : undefined;

  const submit = () => {
    if (!account || !position || amount === undefined) return;
    start(account, (tell) =>
      action === "deposit"
        ? deposit(vault, amount, account, tell)
        : withdraw(vault, isMax ? "everything" : amount, position, account, tell),
    );
    type("");
  };

  return (
    <article aria-label={name}>
      <h2>{name}</h2>
      <dl>
        <div>
          <dt>APY</dt>
          <dd>{apy === undefined ? "…" : percent(apy)}</dd>
        </div>
        <div>
          <dt>Total deposits</dt>
          <dd>
            {show(totalAssets, decimals, 2)} {symbol}
          </dd>
        </div>
        {account && (
          <div>
            <dt>Your deposit</dt>
            <dd>{position ? `${show(position.deposited, decimals, 2)} ${symbol}` : "…"}</dd>
          </div>
        )}
      </dl>
      {account && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="tabs">
            {(["deposit", "withdraw"] as const).map((each) => (
              <button
                key={each}
                type="button"
                aria-pressed={action === each}
                onClick={() => {
                  setAction(each);
                  setIsMax(false);
                }}
              >
                {each === "deposit" ? "Deposit" : "Withdraw"}
              </button>
            ))}
          </div>
          <label>
            Amount
            <span className="amount">
              <input
                inputMode="decimal"
                placeholder="0.0"
                autoComplete="off"
                value={typed}
                onChange={(event) => type(event.target.value)}
              />
              <button
                type="button"
                disabled={!most}
                onClick={() => type(exact(most ?? 0n, decimals), true)}
              >
                Max
              </button>
            </span>
          </label>
          {problem && <p role="alert">{problem}</p>}
          <button disabled={busy || !position || amount === undefined || problem !== undefined}>
            {action === "deposit" ? `Deposit ${symbol}` : `Withdraw ${symbol}`}
          </button>
        </form>
      )}
    </article>
  );
}
