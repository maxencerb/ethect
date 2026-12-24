import { Effect } from "effect";
import { useState } from "react";
import { Address, Connection, type Wallets } from "@ethect/core";
import { ethereum } from "./chains.ts";
import { inWords } from "./errors.ts";
import { run, useWallets } from "./ethect.ts";

export function WalletPicker({ connection }: { readonly connection: Connection.State }) {
  const wallets = useWallets();
  const [error, setError] = useState("");

  if (connection.status === "connected" || connection.status === "reconnecting") {
    const [account] = connection.accounts;
    return (
      <div className="account">
        <span title={account && Address.checksum(account)}>{account && short(account)}</span>
        <button onClick={() => run(Connection.disconnect)}>Disconnect</button>
      </div>
    );
  }
  const connect = (wallet: Wallets.Wallet) =>
    run(
      Connection.connect(wallet).pipe(
        Effect.as(""),
        Effect.catch((error) => Effect.succeed(inWords(error, ethereum))),
        Effect.map(setError),
      ),
    );
  return (
    <div className="wallets">
      {wallets.length === 0 && <p>Install a wallet to begin.</p>}
      {wallets.map((wallet) => (
        <button key={wallet.id} onClick={() => connect(wallet)}>
          {wallet.icon && <img src={wallet.icon} alt="" />}
          {wallet.name}
          {connection.status === "connecting" && connection.wallet === wallet.id && "…"}
        </button>
      ))}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

const short = (address: Address.Address) => {
  const text = Address.checksum(address);
  return `${text.slice(0, 6)}…${text.slice(-4)}`;
};
