import { useMemo } from "react";
import { type Address, Connection } from "@ethect/core";
import { isBusy, useActivity } from "./activity.ts";
import { useStream } from "./hooks.ts";
import { useLive } from "./live.ts";
import { Status } from "./Status.tsx";
import { VaultCard } from "./VaultCard.tsx";
import { apys, positions, type VaultInfo, vaults } from "./vaults.ts";
import { WalletPicker } from "./WalletPicker.tsx";

const remembered = Connection.fromCookie(document.cookie);

export function App() {
  const connection = useStream<Connection.State>(Connection.changes, remembered);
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
        // The key: what is typed for one account is not kept for another.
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
  const activity = useActivity(account);
  return (
    <>
      <Status activity={activity} />
      <div className="vaults">
        {vaults.map((vault) => (
          <VaultCard
            key={vault.address}
            vault={vault}
            apy={rates?.get(vault.address)}
            account={account}
            position={held.value?.get(vault.address)}
            busy={isBusy(activity)}
          />
        ))}
      </div>
    </>
  );
}
