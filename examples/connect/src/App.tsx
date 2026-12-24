import { Effect, Fiber } from "effect";
import { useRef, useState } from "react";
import { Connection, Wallets } from "@ethect/core";
import { Account } from "./Account.tsx";
import { inWords } from "./errors.ts";
import { run, useStream } from "./ethect.ts";
import { Picker } from "./Picker.tsx";

const remembered = Connection.fromCookie(document.cookie);

export function App() {
  const connection = useStream<Connection.State>(Connection.changes, remembered);
  const wallets = useStream(Wallets.changes, []);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const asking = useRef<Fiber.Fiber<unknown, unknown>>(undefined);

  const connect = (wallet: Wallets.Wallet) => {
    setError("");
    asking.current = run(
      Effect.match(Connection.connect(wallet), {
        onSuccess: () => setOpen(false),
        onFailure: (error) => setError(inWords(error)),
      }),
    );
  };
  /** The same for each wallet: its popup closes, its code goes. An extension keeps its window. */
  const cancel = () => {
    if (asking.current) run(Fiber.interrupt(asking.current));
    setError("");
  };

  return (
    <main>
      <h1>Every kind of wallet</h1>
      {connection.status === "connected" ? (
        <Account key={connection.accounts[0]} connection={connection} wallets={wallets} />
      ) : connection.status === "reconnecting" ? (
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
          onCancel={cancel}
          onClose={() => {
            cancel();
            setOpen(false);
          }}
        />
      )}
    </main>
  );
}
