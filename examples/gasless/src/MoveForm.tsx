import { Effect, Option, Result } from "effect";
import { useState } from "react";
import { Address, Amount } from "@ethect/core";
import { review } from "./activity.ts";
import { DECIMALS } from "./contracts.ts";
import type { Opened } from "./device.ts";
import type { Payer } from "./ethect.ts";
import { deposit, send, usdc, withdraw } from "./intents.ts";
import type { Position } from "./vault.ts";

type Props = {
  readonly device: Opened;
  readonly position: Position | undefined;
  readonly busy: boolean;
};
const actions = ["Deposit", "Withdraw", "Send"] as const;

const readAddress = (text: string) =>
  Option.getOrUndefined(Effect.runSync(Effect.option(Address.make(text.trim()))));

export function MoveForm({ device, position, busy }: Props) {
  const account = device.owner.address;
  const [action, setAction] = useState<(typeof actions)[number]>("Deposit");
  const [payer, setPayer] = useState<Payer>("app");
  const [typed, setTyped] = useState("");
  const [isAll, setIsAll] = useState(false);
  const [recipient, setRecipient] = useState("");

  const amount = Result.getOrUndefined(Amount.parseResult(typed, DECIMALS)) || undefined;
  const most = action === "Withdraw" ? position?.deposited : position?.wallet;
  const to = readAddress(recipient);
  const problem =
    typed !== "" && amount === undefined
      ? "This is not an amount of USDC"
      : amount !== undefined && most !== undefined && amount > most
        ? `You have ${usdc(most)}`
        : action === "Send" && recipient !== "" && to === undefined
          ? "This is not an address. Check that you copied all of it"
          : undefined;
  const intent = () => {
    if (amount === undefined || !position) return undefined;
    if (action === "Deposit") return deposit(account, amount);
    if (action === "Withdraw") return withdraw(account, amount, isAll ? position : undefined);
    return to && send(to, amount);
  };

  return (
    <form
      aria-label="Move money"
      onSubmit={(event) => {
        event.preventDefault();
        const wanted = intent();
        if (wanted) review(device, wanted, payer);
      }}
    >
      <div className="buttons">
        {actions.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={action === each}
            onClick={() => {
              setAction(each);
              setTyped("");
              setIsAll(false);
            }}
          >
            {each}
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
            onChange={(event) => {
              setTyped(event.target.value);
              setIsAll(false);
            }}
          />
          <button
            type="button"
            disabled={!most}
            onClick={() => {
              setTyped(Amount.format(most ?? 0n, DECIMALS));
              setIsAll(true);
            }}
          >
            Max
          </button>
        </span>
      </label>
      {action === "Send" && (
        <label>
          To
          <input
            placeholder="0x…"
            autoComplete="off"
            value={recipient}
            onChange={(event) => setRecipient(event.target.value)}
          />
        </label>
      )}
      <fieldset>
        <legend>Who pays the gas</legend>
        <label>
          <input type="radio" checked={payer === "app"} onChange={() => setPayer("app")} />
          The app
        </label>
        <label>
          <input type="radio" checked={payer === "usdc"} onChange={() => setPayer("usdc")} />
          Me, in USDC
        </label>
      </fieldset>
      {problem && <p role="alert">{problem}</p>}
      <button disabled={busy || problem !== undefined || !intent()}>Review</button>
    </form>
  );
}
