import { useMemo } from "react";
import type { Address } from "@ethect/core";
import { type Activity, useActivity } from "./activity.ts";
import { useConnection, useLive } from "./ethect.ts";
import { VaultCard } from "./VaultCard.tsx";
import { apys, positions, type VaultInfo, vaults } from "./vaults.ts";
import { WalletPicker } from "./WalletPicker.tsx";

export function App() {
  const connection = useConnection();
  const account = connection.status === "connected" ? connection.accounts[0] : undefined;
  const listed = useLive(vaults);
  const rates = useLive(apys);

  return (
    <main>
      <header>
        <h1>Morpho vaults</h1>
        <WalletPicker connection={connection} />
      </header>
      {listed.offline && <p role="alert">The network does not answer. Trying again…</p>}
      {!listed.value && !listed.offline && <p>Loading the vaults…</p>}
      {listed.value && (
        // The key: what one account does is not shown to another.
        <Vaults key={account} account={account} vaults={listed.value} rates={rates.value} />
      )}
    </main>
  );
}

type Props = {
  readonly account: Address.Address | undefined;
  readonly vaults: ReadonlyArray<VaultInfo>;
  readonly rates: ReadonlyMap<Address.Address, number> | undefined;
};

function Vaults({ account, vaults, rates }: Props) {
  const held = useLive(useMemo(() => positions(account), [account]));
  const { activity, start, giveUp, busy } = useActivity(account);
  return (
    <>
      <Status activity={activity} giveUp={giveUp} />
      <div className="vaults">
        {vaults.map((vault) => (
          <VaultCard
            key={vault.address}
            vault={vault}
            apy={rates?.get(vault.address)}
            account={account}
            position={held.value?.get(vault.address)}
            start={start}
            busy={busy}
          />
        ))}
      </div>
    </>
  );
}

function Status({ activity, giveUp }: { activity: Activity; giveUp: () => void }) {
  switch (activity.status) {
    case "idle":
      return null;
    case "signing":
      return <p role="status">{activity.doing}: confirm in your wallet</p>;
    case "pending":
      return <p role="status">{activity.doing}…</p>;
    default:
      return (
        <p role="status" className={activity.status}>
          {activity.text}
          {activity.status === "failed" && activity.stuck && (
            <button onClick={giveUp}>Forget it</button>
          )}
        </p>
      );
  }
}
