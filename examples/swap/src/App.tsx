import { Effect } from "effect";
import { useState } from "react";
import type { Address } from "@ethect/core";
import { type Activity, useActivity } from "./activity.ts";
import { parse, show } from "./amounts.ts";
import { chain } from "./chain.ts";
import { type Token, TOKENS } from "./contracts.ts";
import { useConnection } from "./ethect.ts";
import { useBalance, usePrice } from "./market.ts";
import { leastOf, swap } from "./swap.ts";
import { WalletPicker } from "./WalletPicker.tsx";

/** The two things a trader may set: how far the price may move, and for how long. */
const SLIPPAGES = [10, 50, 100];
const MINUTES = [1, 20, 60];

export function App() {
  const connection = useConnection();
  const account = connection.status === "connected" ? connection.accounts[0] : undefined;
  return (
    <main>
      <header>
        <h1>Swap</h1>
        <WalletPicker connection={connection} />
      </header>
      {/* The key: what one account does is not shown to another. */}
      <Form key={account} account={account} />
      <footer>On {chain.name}</footer>
    </main>
  );
}

function Form({ account }: { readonly account: Address.Address | undefined }) {
  const [from, setFrom] = useState(TOKENS[0]!);
  const [to, setTo] = useState(TOKENS[2]!);
  const [typed, setTyped] = useState("");
  const [slippage, setSlippage] = useState(50);
  const [minutes, setMinutes] = useState(20);

  const amount = parse(typed, from.decimals);
  const price = usePrice(from, to, amount);
  const balance = useBalance(from, account);
  const { activity, start, giveUp, busy } = useActivity(account);

  const pick = (set: (token: Token) => void, other: Token, setOther: (token: Token) => void) =>
    function (symbol: string) {
      const token = TOKENS.find((each) => each.symbol === symbol)!;
      if (token === other) setOther(token === from ? to : from);
      set(token);
    };

  const quote = price.status === "ready" ? price.quote : undefined;
  const least = quote && leastOf(quote.amountOut, from.address === to.address ? 0 : slippage);
  const problem = !account
    ? "Connect a wallet"
    : typed.trim() === ""
      ? "Enter an amount"
      : !amount
        ? `Not an amount of ${from.symbol}`
        : balance !== undefined && amount > balance
          ? `Not enough ${from.symbol}`
          : price.status === "none"
            ? "No pool for this swap"
            : !quote
              ? "Looking for a price…"
              : undefined;

  const submit = () => {
    if (!account || !quote || least === undefined) return;
    const order = { from, to, quote, least, seconds: minutes * 60 };
    start((tell) =>
      Effect.map(swap(order, account, tell), (received) => {
        const paid = `${show(quote.amountIn, from.decimals)} ${from.symbol}`;
        return `Swapped ${paid} for ${show(received, to.decimals)} ${to.symbol}`;
      }),
    );
  };

  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label>
          You pay
          <input
            inputMode="decimal"
            placeholder="0"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        <TokenSelect label="Token to pay" value={from} onChange={pick(setFrom, to, setTo)} />
        <p className="hint">
          {account && (balance === undefined ? "…" : `You hold ${show(balance, from.decimals)}`)}
        </p>
        <label>
          You receive
          <output>{quote ? show(quote.amountOut, to.decimals) : "0"}</output>
        </label>
        <TokenSelect label="Token to receive" value={to} onChange={pick(setTo, from, setFrom)} />
        <p className="hint" aria-live="polite">
          {price.status === "offline" && "The network does not answer. Trying again…"}
          {least !== undefined && `At least ${show(least, to.decimals)} ${to.symbol}`}
        </p>
        <fieldset>
          <label>
            Slippage
            <select value={slippage} onChange={(event) => setSlippage(Number(event.target.value))}>
              {SLIPPAGES.map((each) => (
                <option key={each} value={each}>
                  {each / 100}%
                </option>
              ))}
            </select>
          </label>
          <label>
            Deadline
            <select value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
              {MINUTES.map((each) => (
                <option key={each} value={each}>
                  {each} min
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        <button type="submit" disabled={busy || problem !== undefined}>
          {busy ? "Swapping…" : (problem ?? "Swap")}
        </button>
      </form>
      <Status activity={activity} giveUp={giveUp} />
    </>
  );
}

function TokenSelect(props: { label: string; value: Token; onChange: (symbol: string) => void }) {
  return (
    <select
      aria-label={props.label}
      value={props.value.symbol}
      onChange={(event) => props.onChange(event.target.value)}
    >
      {TOKENS.map(({ symbol }) => (
        <option key={symbol}>{symbol}</option>
      ))}
    </select>
  );
}

function Status({ activity, giveUp }: { activity: Activity; giveUp: () => void }) {
  switch (activity.status) {
    case "idle":
      return null;
    case "signing":
      return <p role="status">{activity.doing}: confirm in your wallet</p>;
    case "pending":
      return <p role="status">{activity.doing}…</p>;
    default:
      return (
        <p role="status" className={activity.status}>
          {activity.text}
          {activity.status === "failed" && activity.stuck && (
            <button onClick={giveUp}>Forget it</button>
          )}
        </p>
      );
  }
}
