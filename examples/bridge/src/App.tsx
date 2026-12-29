import "@ethect/ui/react"; // the type of the tag
import { useState } from "react";
import { type Address, Call } from "@ethect/core";
import { BridgeForm } from "./BridgeForm.tsx";
import { ethereum, l2 } from "./chains.ts";
import { useLive } from "./live.ts";
import { Transfers } from "./Transfers.tsx";

export function App() {
  const [account, setAccount] = useState<Address.Address>();
  return (
    <main>
      <header>
        <h1>
          {ethereum.name} ⇄ {l2.name}
        </h1>
        <ethect-wallet
          network-button="name"
          onconnected={({ detail }) => setAccount(detail.accounts[0])}
          ondisconnected={() => setAccount(undefined)}
        />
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
