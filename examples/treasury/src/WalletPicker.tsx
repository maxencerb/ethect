import { Effect } from "effect";
import { useState } from "react";
import { Connection, Wallets } from "@ethect/core";
import { inWords } from "./errors.ts";
import { run } from "./ethect.ts";
import { useStream } from "./hooks.ts";

export function WalletPicker({ connection }: { readonly connection: Connection.State }) {
  const wallets = useStream(Wallets.changes, []);
  const [error, setError] = useState("");

  if (connection._tag === "Connected" || connection._tag === "Reconnecting") {
    return (
      <div className="wallets">
        <button onClick={() => run(Connection.disconnect)}>Disconnect</button>
      </div>
    );
  }
  const connect = (wallet: Wallets.Wallet) =>
    run(
      Connection.connect(wallet).pipe(
        Effect.as(""),
        Effect.catch((error) => Effect.succeed(inWords(error))),
        Effect.map(setError),
      ),
    );
  return (
    <div className="wallets">
      {wallets.length === 0 && <p>There is no wallet in this browser.</p>}
      {wallets.map((wallet) => (
        <button key={wallet.id} onClick={() => connect(wallet)}>
          {wallet.icon && <img src={wallet.icon} alt="" />}
          {wallet.name}
          {connection._tag === "Connecting" && connection.wallet === wallet.id && "…"}
        </button>
      ))}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
