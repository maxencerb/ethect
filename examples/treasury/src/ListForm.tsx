import { useMemo, useState } from "react";
import { Address } from "@ethect/core";
import { check, type Checked, type Held, read } from "./list.ts";
import { useNames } from "./names.ts";
import { amountText, type Payment, tokens, totalText, USDC } from "./payments.ts";

type Props = {
  /** Who pays, and what they hold. */
  readonly payer: Address.Address;
  readonly held: Held | undefined;
  readonly text: string;
  readonly onText: (text: string) => void;
  /** Why the list cannot be paid now, when it cannot. */
  readonly busy: string | undefined;
  readonly button: string;
  readonly notes: string;
  readonly onPay: (payments: ReadonlyArray<Payment>) => void;
};

/** The list, as text, with each line checked while it is typed. */
export function ListForm({ payer, held, text, onText, busy, button, notes, onPay }: Props) {
  const [symbol, setSymbol] = useState(USDC.symbol);
  const lines = useMemo(
    () =>
      read(
        text,
        tokens.find((token) => token.symbol === symbol)!,
      ),
    [text, symbol],
  );
  const found = useNames(lines.flatMap(({ name }) => name ?? []));
  const list = useMemo(() => check(lines, found, payer, held), [lines, found, payer, held]);
  const wrong = list.lines.filter(({ state }) => state === "wrong").length;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (list.isReady && busy === undefined) onPay(list.payments);
      }}
    >
      <label>
        Payments, one on each line: address or name, amount, note
        <textarea
          rows={8}
          spellCheck={false}
          placeholder={"ada.eth, 1250.50, Invoice 12\ngrace.eth, 0.2 ETH, Travel"}
          value={text}
          onChange={(event) => onText(event.target.value)}
        />
      </label>
      <label className="token">
        An amount alone is in
        <select value={symbol} onChange={(event) => setSymbol(event.target.value)}>
          {tokens.map((token) => (
            <option key={token.symbol}>{token.symbol}</option>
          ))}
        </select>
      </label>
      <p className="hint">{notes}</p>
      {list.lines.length > 0 && (
        <div className="lines">
          <table aria-label="The list as it is read">
            <tbody>
              {list.lines.map((line) => (
                <Row key={line.number} line={line} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.problems.map((problem) => (
        <p key={problem} role="alert">
          {problem}
        </p>
      ))}
      {wrong > 0 && (
        <p role="alert">{wrong === 1 ? "1 line is wrong" : `${wrong} lines are wrong`}</p>
      )}
      <button disabled={!list.isReady || busy !== undefined}>
        {busy ??
          (list.payments.length === 0
            ? button
            : `${button} ${countText(list.payments.length)}: ${totalText(list.payments)}`)}
      </button>
    </form>
  );
}

export const countText = (count: number) => (count === 1 ? "1 payment" : `${count} payments`);

function Row({ line }: { readonly line: Checked }) {
  const { address, amount, name, note, number, problem, state, token, who } = line;
  return (
    <tr className={state}>
      <td>{number}</td>
      <td>
        {name ?? (address ? null : who)} {address && <code>{Address.checksum(address)}</code>}
      </td>
      <td>{amount !== undefined && amountText(amount, token)}</td>
      <td>{state === "looking" ? "Looking up the name…" : (problem ?? note)}</td>
    </tr>
  );
}
