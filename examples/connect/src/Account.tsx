import { Effect } from "effect";
import { type FormEvent, useState } from "react";
import { Address, Amount, Connection, Signer, Tx, type Wallets } from "@ethect/core";
import { WalletConnect } from "@ethect/walletconnect";
import { Asking } from "./Asking.tsx";
import { type Failure, inWords } from "./errors.ts";
import { chain, run, type Services, useStream } from "./ethect.ts";

interface Props {
  readonly connection: Connection.Connected;
  readonly wallets: ReadonlyArray<Wallets.Wallet>;
}

/** The account, one signature, and one payment. */
export function Account({ connection, wallets }: Props) {
  const [session] = useStream(WalletConnect.changes, []);
  const [status, setStatus] = useState("");
  const [asking, setAsking] = useState(false);
  const wallet = wallets.find(({ id }) => id === connection.wallet);
  // Of a phone, the list only knows WalletConnect: its session has the name of the wallet.
  const name = (connection.wallet === "walletConnect" ? session?.peer.name : wallet?.name) ?? "";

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
  const sign = Effect.map(Signer.signMessage("Hello"), (signature) => `Signed: ${signature}`);
  const pay = (to: string, amount: string) =>
    Effect.gen(function* () {
      const pending = yield* Tx.submit({
        to: yield* Address.make(to),
        value: yield* Amount.parse(amount, 18),
      });
      setAsking(false);
      setStatus(wallet?.id === "safe" ? "Waiting for the owners of the Safe…" : "Sent…");
      yield* Tx.wait(pending);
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
        <span title={Address.checksum(connection.accounts[0])}>
          {short(connection.accounts[0])} in {name}
        </span>
        <button onClick={() => run(Connection.disconnect)}>Disconnect</button>
      </header>
      {connection.chainId !== chain.id && (
        <button disabled={asking} onClick={() => act(Effect.as(Connection.switchChain(chain), ""))}>
          Switch to {chain.name}
        </button>
      )}
      <button disabled={asking} onClick={() => act(sign)}>
        Sign a message
      </button>
      <form onSubmit={onPay}>
        <input name="to" aria-label="Address" placeholder="0x…" autoComplete="off" required />
        <input name="amount" aria-label="Ether" placeholder="0.01" autoComplete="off" required />
        <button disabled={asking}>Pay</button>
      </form>
      <Asking wallet={asking ? name : undefined} />
      {status && <p role="status">{status}</p>}
    </>
  );
}

const short = (address: Address.Address) => {
  const text = Address.checksum(address);
  return `${text.slice(0, 6)}…${text.slice(-4)}`;
};
