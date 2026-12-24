import { Call, Connection } from "@ethect/core";
import { BridgeForm } from "./BridgeForm.tsx";
import { ethereum, l2 } from "./chains.ts";
import { useStream } from "./hooks.ts";
import { useLive } from "./live.ts";
import { Transfers } from "./Transfers.tsx";
import { WalletPicker } from "./WalletPicker.tsx";

const remembered = Connection.fromCookie(document.cookie);

export function App() {
  const connection = useStream<Connection.State>(Connection.changes, remembered);
  const account = connection.status === "connected" ? connection.accounts[0] : undefined;
  return (
    <main>
      <header>
        <h1>
          {ethereum.name} ⇄ {l2.name}
        </h1>
        <WalletPicker connection={connection} />
      </header>
      <Away chain={ethereum} />
      <Away chain={l2} />
      {account && <BridgeForm key={account} account={account} />}
      <Transfers account={account} />
    </main>
  );
}

/** Says that a chain does not answer. The other one still does. */
function Away({ chain }: { readonly chain: typeof ethereum }) {
  const { offline } = useLive(Call.blockNumber, chain);
  return offline && <p role="alert">{chain.name} does not answer. Trying again…</p>;
}
