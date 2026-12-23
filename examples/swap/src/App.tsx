import { useState } from "react";
import { Connection } from "@ethect/core";
import { parse, show } from "./amounts.ts";
import type { Token } from "./config.ts";
import { chain, deployment, useStream } from "./ethect.tsx";
import { useBalance, useQuote } from "./market.ts";
import { leastOf } from "./swap.ts";
import { useSwap } from "./useSwap.ts";
import { WalletPicker } from "./WalletPicker.tsx";

const { tokens } = deployment;

/** The two things a trader may set: how far the price may move, and for how long. */
const SLIPPAGES = [10, 50, 100];
const MINUTES = [1, 20, 60];

export function App() {
  const connection = useStream(Connection.changes, { status: "disconnected" });
  const account = connection.status === "connected" ? connection.accounts[0] : undefined;

  const [from, setFrom] = useState(tokens[0]!);
  const [to, setTo] = useState(tokens[2]!);
  const [typed, setTyped] = useState("");
  const [slippage, setSlippage] = useState(50);
  const [minutes, setMinutes] = useState(20);

  const amount = parse(typed, from.decimals);
  const price = useQuote(from, to, amount);
  const balance = useBalance(from, account);
  const { state, start } = useSwap(account);

  const pick = (set: (token: Token) => void, other: Token, setOther: (token: Token) => void) =>
    function (symbol: string) {
      const token = tokens.find((each) => each.symbol === symbol)!;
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
  const running = state.status === "running";

  return (
    <main>
      <header>
        <h1>Swap</h1>
        <WalletPicker connection={connection} />
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (quote && least !== undefined)
            start({ from, to, quote, least, seconds: minutes * 60 });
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
          {price.status === "failed" && price.message}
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
        <button type="submit" disabled={running || problem !== undefined}>
          {running ? "Swapping…" : (problem ?? "Swap")}
        </button>
      </form>
      {state.status !== "idle" && (
        <p role="status" className={state.status}>
          {state.text}
        </p>
      )}
      <footer>On {chain.name}</footer>
    </main>
  );
}

function TokenSelect(props: { label: string; value: Token; onChange: (symbol: string) => void }) {
  return (
    <select
      aria-label={props.label}
      value={props.value.symbol}
      onChange={(event) => props.onChange(event.target.value)}
    >
      {tokens.map(({ symbol }) => (
        <option key={symbol}>{symbol}</option>
      ))}
    </select>
  );
}
