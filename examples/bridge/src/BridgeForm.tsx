import { Duration, Effect } from "effect";
import { type FormEvent, useEffect, useId, useMemo, useState } from "react";
import { type Address, Amount, type Chain } from "@ethect/core";
import {
  type Direction,
  fromOf,
  holdings,
  type Quote,
  quote,
  type Refused,
  send,
  symbolOn,
  toOf,
} from "./bridge.ts";
import { ethereum, l2, USUAL } from "./chains.ts";
import { type Failure, inWords } from "./errors.ts";
import { run } from "./ethect.ts";
import { useRun } from "./hooks.ts";
import { useLive } from "./live.ts";
import { ETH, show, showFee, type Token, TOKENS } from "./tokens.ts";

/** What the form says of an amount: what it costs, or why it does not go. */
type Answer = { readonly quote: Quote } | { readonly problem: string };

const words = (error: Failure | Refused, chain: Chain.Chain) =>
  error._tag === "Refused" ? error.message : inWords(error, chain);

export function BridgeForm({ account }: { readonly account: Address.Address }) {
  const id = useId();
  const [direction, setDirection] = useState<Direction>("deposit");
  const [token, setToken] = useState<Token>(ETH);
  const [text, setText] = useState("");
  const [saying, setSaying] = useState("");
  const [problem, setProblem] = useState("");
  const [isBusy, setBusy] = useState(false);

  const from = fromOf(direction);
  const to = toOf(direction);
  const held = useHeld(account, token, from);
  const heldThere = useHeld(account, token, to);

  const typed = useMemo(
    () => Effect.runSync(Effect.result(Amount.parse(text, token.decimals))),
    [text, token],
  );
  const amount = typed._tag === "Success" && typed.success > 0n ? typed.success : undefined;
  const answer = useQuote(direction, token, amount, account);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (amount === undefined || isBusy) return;
    setBusy(true);
    setProblem("");
    run(
      send(direction, token, amount, account, setSaying).pipe(
        Effect.match({
          onSuccess: () => setText(""),
          onFailure: (error) => setProblem(words(error, from)),
        }),
        Effect.ensuring(
          Effect.sync(() => {
            setSaying("");
            setBusy(false);
          }),
        ),
      ),
    );
  };

  /** All of it, less the fee when it is paid with the same ether. */
  const max = () => {
    if (held.value === undefined) return;
    const { units } = held.value;
    if (token.at) return setText(Amount.format(units, token.decimals));
    run(
      quote(direction, token, 1n, account).pipe(
        Effect.match({
          onSuccess: ({ reserve }) =>
            setText(Amount.format(units > reserve ? units - reserve : 0n, token.decimals)),
          onFailure: (error) => setProblem(words(error, from)),
        }),
      ),
    );
  };

  const wait = answer && "quote" in answer ? answer.quote.wait : undefined;
  return (
    <form onSubmit={submit} aria-label="Move">
      <div className="tabs">
        {(["deposit", "withdrawal"] as const).map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={one === direction}
            disabled={isBusy}
            onClick={() => setDirection(one)}
          >
            To {toOf(one).name}
          </button>
        ))}
      </div>
      <label htmlFor={id}>Amount</label>
      <div className="amount">
        <input
          id={id}
          value={text}
          onChange={({ target }) => setText(target.value)}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          disabled={isBusy}
        />
        <button type="button" onClick={max} disabled={isBusy || held.value === undefined}>
          Max
        </button>
        <select
          aria-label="Token"
          value={token.symbol}
          disabled={isBusy}
          onChange={({ target }) => setToken(TOKENS.find(({ symbol }) => symbol === target.value)!)}
        >
          {TOKENS.map((one) => (
            <option key={one.symbol} value={one.symbol}>
              {symbolOn(one, from)}
            </option>
          ))}
        </select>
      </div>
      <dl>
        <Held of={from} token={token} units={held.value?.units} />
        <Held of={to} token={token} units={heldThere.value?.units} />
        <div>
          <dt>Takes</dt>
          <dd>
            {direction === "deposit"
              ? USUAL.crossing
              : `${wait ? `about ${Math.round(Duration.toDays(wait))} days` : USUAL.challenge}, and three transactions`}
          </dd>
        </div>
        {answer && "quote" in answer && (
          <>
            <div>
              <dt>Fee on {from.name}</dt>
              <dd>{showFee(answer.quote.fee)}</dd>
            </div>
            {answer.quote.later !== undefined && (
              <div>
                <dt>Later, on {ethereum.name}</dt>
                <dd>about {showFee(answer.quote.later)}</dd>
              </div>
            )}
          </>
        )}
      </dl>
      {token.symbol === "USDC" && (
        <p className="note">
          USDC goes to {l2.name} as USDbC, which is not the USDC most apps there use.
        </p>
      )}
      {text !== "" && typed._tag === "Failure" && (
        <p role="alert">
          {token.symbol} has {token.decimals} decimals: write a number like 1.5
        </p>
      )}
      {answer && "quote" in answer && answer.quote.warning && (
        <p className="warning">{answer.quote.warning}</p>
      )}
      {answer && "problem" in answer && !isBusy && <p role="alert">{answer.problem}</p>}
      {problem && !isBusy && <p role="alert">{problem}</p>}
      <button disabled={isBusy || !answer || !("quote" in answer)}>
        {saying || `Move to ${to.name}`}
      </button>
    </form>
  );
}

function Held({
  of,
  token,
  units,
}: {
  readonly of: Chain.Chain;
  readonly token: Token;
  readonly units: bigint | undefined;
}) {
  return (
    <div>
      <dt>You have on {of.name}</dt>
      <dd>
        {units === undefined ? "…" : `${show(units, token.decimals, 6)} ${symbolOn(token, of)}`}
      </dd>
    </div>
  );
}

function useHeld(account: Address.Address, token: Token, chain: Chain.Chain) {
  const contract = chain.id === l2.id ? token.at?.l2 : token.at?.ethereum;
  return useLive(
    useMemo(() => holdings(account, contract), [account, contract]),
    chain,
  );
}

/** What the amount in the form costs, asked once the person stops typing, then every 15 seconds. */
function useQuote(
  direction: Direction,
  token: Token,
  amount: bigint | undefined,
  account: Address.Address,
) {
  const [answer, setAnswer] = useState<Answer>();
  useEffect(() => setAnswer(undefined), [direction, token, amount, account]);
  useRun(
    useMemo(
      () =>
        amount === undefined
          ? Effect.void
          : quote(direction, token, amount, account).pipe(
              Effect.match({
                onSuccess: (quote) => setAnswer({ quote }),
                onFailure: (error) => setAnswer({ problem: words(error, fromOf(direction)) }),
              }),
              Effect.delay("300 millis"),
              Effect.andThen(Effect.sleep("15 seconds")),
              Effect.forever,
            ),
      [direction, token, amount, account],
    ),
  );
  return answer;
}
