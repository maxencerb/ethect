import { Effect, Result } from "effect";
import { useState } from "react";
import { type Address, Amount } from "@ethect/core";
import { start } from "./activity.ts";
import { deposit, withdraw } from "./deposit.ts";
import type { Position, VaultInfo } from "./vaults.ts";

type Props = {
  readonly vault: VaultInfo;
  readonly apy: number | undefined;
  readonly account: Address.Address | undefined;
  readonly position: Position | undefined;
  readonly busy: boolean;
};

/** Thousands with commas. `Amount.format` cuts the digits, and it is never rounded up. */
const short = new Intl.NumberFormat("en", { maximumFractionDigits: 20 });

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

  const show = (units: bigint) =>
    `${short.format(Amount.format(units, decimals, { digits: 2 }))} ${symbol}`;
  const amount = Result.getOrElse(Amount.parseResult(typed, decimals), () => 0n);
  const most = action === "deposit" ? position?.wallet : position?.deposited;
  const problem =
    typed === "" || busy
      ? undefined
      : amount === 0n
        ? `This is not an amount of ${symbol}`
        : most !== undefined && amount > most
          ? `You have ${Amount.format(most, decimals)} ${symbol}`
          : undefined;

  const submit = () => {
    if (!account || !position || amount === 0n) return;
    start(account, (tell) =>
      (action === "deposit"
        ? deposit(vault, amount, account, tell)
        : withdraw(vault, isMax ? "everything" : amount, position, account, tell)
      ).pipe(Effect.tap(() => Effect.sync(() => setTyped((now) => (now === typed ? "" : now))))),
    );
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
          <dd>{show(totalAssets)}</dd>
        </div>
        {account && (
          <div>
            <dt>Your deposit</dt>
            <dd>{position ? show(position.deposited) : "…"}</dd>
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
                onClick={() => type(Amount.format(most ?? 0n, decimals), true)}
              >
                Max
              </button>
            </span>
          </label>
          {problem && <p role="alert">{problem}</p>}
          <button disabled={busy || !position || amount === 0n || problem !== undefined}>
            {action === "deposit" ? `Deposit ${symbol}` : `Withdraw ${symbol}`}
          </button>
        </form>
      )}
    </article>
  );
}
