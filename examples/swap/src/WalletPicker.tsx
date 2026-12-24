import { useState } from "react";
import { Effect } from "effect";
import { Address, Connection, Wallets } from "@ethect/core";
import { run, useStream } from "./ethect.tsx";

export const useWallets = () => useStream(Wallets.changes, []);

export const short = (account: Address.Address) => {
  const text = Address.checksum(account);
  return `${text.slice(0, 6)}…${text.slice(-4)}`;
};

const connect = (wallet: Wallets.Wallet) =>
  Connection.connect(wallet).pipe(
    Effect.as(""),
    Effect.catchTag("SignerRejected", () => Effect.succeed("You declined the connection.")),
    Effect.catch((error) => Effect.succeed(error.message)),
  );

export function WalletPicker({ connection }: { connection: Connection.State }) {
  const wallets = useWallets();
  const [said, setSaid] = useState("");

  if (connection.status === "connected" || connection.status === "reconnecting") {
    const [account] = connection.accounts;
    return (
      <div className="wallet">
        <span>{account ? short(account) : "Reconnecting…"}</span>
        <button onClick={() => void run(Connection.disconnect)}>Disconnect</button>
      </div>
    );
  }
  if (wallets.length === 0)
    return <p className="wallet">No wallet is installed in this browser.</p>;
  return (
    <div className="wallet">
      {wallets.map((wallet) => (
        <button
          key={wallet.id}
          onClick={() => void run(Effect.map(connect(wallet), (text) => setSaid(text)))}
        >
          {wallet.icon && <img src={wallet.icon} alt="" width={18} height={18} />}
          Connect {wallet.name}
          {connection.status === "connecting" && connection.wallet === wallet.id && "…"}
        </button>
      ))}
      {said && <p role="alert">{said}</p>}
    </div>
  );
}
