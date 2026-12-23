import { useState } from "react";
import type { Address } from "@ethect/core";
import { exact, parse, percent, show } from "./amounts.ts";
import type { useActivity } from "./activity.ts";
import { deposit, withdraw } from "./deposit.ts";
import type { Position, VaultInfo } from "./vaults.ts";

type Props = {
  readonly vault: VaultInfo;
  readonly apy: number | undefined;
  readonly account: Address.Address | undefined;
  readonly position: Position | undefined;
  readonly start: ReturnType<typeof useActivity>["start"];
  readonly busy: boolean;
};

export function VaultCard({ vault, apy, account, position, start, busy }: Props) {
  const { name, symbol, decimals, totalAssets } = vault;
  const [action, setAction] = useState<"deposit" | "withdraw">("deposit");
  const [typed, setTyped] = useState("");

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
    start((tell) =>
      action === "deposit"
        ? deposit(vault, amount, account, tell)
        : withdraw(vault, amount, position, account, tell),
    );
    setTyped("");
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
            {show(totalAssets, decimals)} {symbol}
          </dd>
        </div>
        {account && (
          <div>
            <dt>Your deposit</dt>
            <dd>{position ? `${show(position.deposited, decimals)} ${symbol}` : "…"}</dd>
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
                onClick={() => setAction(each)}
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
                onChange={(event) => setTyped(event.target.value)}
              />
              <button
                type="button"
                disabled={!most}
                onClick={() => setTyped(exact(most ?? 0n, decimals))}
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
