import { Effect, Result } from "effect";
import { useState } from "react";
import { type Address, Amount, Connection } from "@ethect/core";
import { isBusy, start, useActivity } from "./activity.ts";
import { type Token, TOKENS } from "./contracts.ts";
import { chain } from "./ethect.ts";
import { useStream } from "./hooks.ts";
import { useBalance, usePrice } from "./market.ts";
import { leastOf } from "./router.ts";
import { Status } from "./Status.tsx";
import { swap } from "./swap.ts";
import { WalletPicker } from "./WalletPicker.tsx";

const remembered = Connection.fromCookie(document.cookie);

/** How far the price may move before the swap is mined, in hundredths of a percent. */
const SLIPPAGES = [10, 50, 100];
/** A swap that moves the price by more than this says so. */
const MUCH = 0.05;

/** Thousands with commas. `Amount.format` cuts the digits, and it is never rounded up. */
const short = new Intl.NumberFormat("en", { maximumFractionDigits: 20 });
const show = (units: bigint, { decimals }: Token) =>
  short.format(Amount.format(units, decimals, { digits: 6 }));

export function App() {
  const connection = useStream<Connection.State>(Connection.changes, remembered);
  const account = connection._tag === "Connected" ? connection.accounts[0] : undefined;
  return (
    <main>
      <header>
        <h1>Swap</h1>
        <WalletPicker connection={connection} />
      </header>
      <Form account={account} />
      <footer>On {chain.name}</footer>
    </main>
  );
}

function Form({ account }: { readonly account: Address.Address | undefined }) {
  const [from, setFrom] = useState(TOKENS[0]!);
  const [to, setTo] = useState(TOKENS[1]!);
  const [typed, setTyped] = useState("");
  const [slippage, setSlippage] = useState(50);

  const amount = Result.getOrElse(Amount.parseResult(typed, from.decimals), () => 0n);
  const price = usePrice(from, to, amount);
  const balance = useBalance(from, account);
  const activity = useActivity(account);
  const busy = isBusy(activity);

  const pick = (set: (token: Token) => void, other: Token, setOther: (token: Token) => void) =>
    function (symbol: string) {
      const token = TOKENS.find((each) => each.symbol === symbol)!;
      if (token === other) setOther(token === from ? to : from);
      set(token);
    };

  const quote = price.status === "ready" ? price.quote : undefined;
  const least = quote && leastOf(quote.amountOut, slippage);
  const moves = quote !== undefined && quote.impact > MUCH;
  const problem = !account
    ? "Connect a wallet"
    : typed.trim() === ""
      ? "Enter an amount"
      : amount === 0n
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
    start(account, (tell) =>
      Effect.map(swap({ from, to, quote, least }, account, tell), (received) => {
        setTyped((now) => (now === typed ? "" : now));
        const paid = `${Amount.format(quote.amountIn, from.decimals)} ${from.symbol}`;
        return `Swapped ${paid} for ${Amount.format(received, to.decimals)} ${to.symbol}`;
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
          {account && (balance === undefined ? "…" : `You hold ${show(balance, from)}`)}
        </p>
        <label>
          You receive
          <output>{quote ? show(quote.amountOut, to) : "0"}</output>
        </label>
        <TokenSelect label="Token to receive" value={to} onChange={pick(setTo, from, setFrom)} />
        <p className="hint" aria-live="polite">
          {price.status === "offline" && "The network does not answer. Trying again…"}
          {least !== undefined && `At least ${show(least, to)} ${to.symbol}`}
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
        </fieldset>
        {moves && (
          <p role="alert">
            This swap moves the price: you get {Math.round(quote.impact * 100)}% less than a small
            one gives for each {from.symbol}.
          </p>
        )}
        <button type="submit" disabled={busy || problem !== undefined}>
          {activity.status === "open"
            ? "Look at your wallet first"
            : busy
              ? "Swapping…"
              : (problem ?? (moves ? "Swap anyway" : "Swap"))}
        </button>
      </form>
      <Status activity={activity} />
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
