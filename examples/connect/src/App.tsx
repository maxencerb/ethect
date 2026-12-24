import { Effect } from "effect";
import { useState } from "react";
import { Connection, Wallets } from "@ethect/core";
import { Account } from "./Account.tsx";
import { inWords } from "./errors.ts";
import { run } from "./ethect.ts";
import { useStream } from "./hooks.ts";
import { Picker } from "./Picker.tsx";

const remembered = Connection.fromCookie(document.cookie);

export function App() {
  const connection = useStream<Connection.State>(Connection.changes, remembered);
  const wallets = useStream(Wallets.changes, []);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  // While another wallet is asked, the page goes on showing the account there is.
  const shown = connection.status === "connecting" ? connection.replaces : connection;

  const connect = (wallet: Wallets.Wallet) => {
    setError("");
    run(
      Effect.match(Connection.connect(wallet), {
        onSuccess: () => setOpen(false),
        onFailure: (error) => setError(inWords(error)),
      }),
    );
  };

  return (
    <main>
      <h1>Every kind of wallet</h1>
      {shown?.status === "connected" ? (
        <Account
          key={shown.accounts[0]}
          connection={shown}
          wallets={wallets}
          onChange={() => setOpen(true)}
        />
      ) : shown?.status === "reconnecting" || (connection.status === "connecting" && !open) ? (
        <p>Connecting…</p>
      ) : (
        <button onClick={() => setOpen(true)}>Connect a wallet</button>
      )}
      {open && (
        <Picker
          wallets={wallets}
          asked={connection.status === "connecting" ? connection.wallet : undefined}
          error={error}
          onPick={connect}
          onCancel={() => run(Connection.cancel)}
          onClose={() => {
            run(Connection.cancel);
            setError("");
            setOpen(false);
          }}
        />
      )}
    </main>
  );
}
