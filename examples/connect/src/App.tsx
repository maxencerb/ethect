import "@ethect/ui/react"; // the type of the tag
import { Effect, Schedule } from "effect";
import { type FormEvent, useState } from "react";
import { Address, Amount, Signer, Tx } from "@ethect/core";
import { SafeApp } from "@ethect/core/safe";
import { WalletUi } from "@ethect/ui";
import { type Failure, inWords } from "./errors.ts";
import { run, type Services } from "./ethect.ts";

/** The button, one signature and one payment. They are the same for every wallet. */
export function App() {
  const [status, setStatus] = useState("");
  const [asking, setAsking] = useState(false);

  /** One thing at a time: `asking` while the wallet has to be looked at. */
  const act = (action: Effect.Effect<string, Failure, Services>) => {
    setAsking(true);
    setStatus("");
    run(
      Effect.match(action, { onSuccess: setStatus, onFailure: (e) => setStatus(inWords(e)) }).pipe(
        Effect.ensuring(Effect.sync(() => setAsking(false))),
      ),
    );
  };
  const sign = Effect.gen(function* () {
    yield* WalletUi.connect; // with nobody connected, the list opens first
    return `Signed: ${yield* Signer.signMessage("Hello")}`;
  });
  const pay = (to: string, amount: string) =>
    Effect.gen(function* () {
      const payment = { to: yield* Address.make(to), value: yield* Amount.parse(amount, 18) };
      const { wallet } = yield* WalletUi.connect;
      const pending = yield* Tx.submit(payment);
      setAsking(false);
      setStatus(wallet === SafeApp.id ? "Waiting for the owners of the Safe…" : "Sent…");
      // The node may be away for a while: until the end is known, nobody is told to pay again.
      yield* Tx.wait(pending).pipe(
        Effect.retry({
          while: (error) => !Tx.isOutcome(error) && error._tag !== "TxLost",
          schedule: Schedule.spaced("3 seconds"),
        }),
      );
      return `Paid ${amount} ether`;
    });
  const onPay = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    act(pay(form.get("to") as string, form.get("amount") as string));
  };

  return (
    <>
      <header>
        <h1>Every kind of wallet</h1>
        <ethect-wallet />
      </header>
      <main>
        <button disabled={asking} onClick={() => act(sign)}>
          Sign a message
        </button>
        <form onSubmit={onPay}>
          <input name="to" aria-label="Address" placeholder="0x…" autoComplete="off" required />
          <input name="amount" aria-label="Ether" placeholder="0.01" autoComplete="off" required />
          <button disabled={asking}>Pay</button>
        </form>
        <p role="status">{status}</p>
      </main>
    </>
  );
}
