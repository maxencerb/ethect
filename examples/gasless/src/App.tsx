import { AccountPage } from "./AccountPage.tsx";
import { type Mine, type Opened, useDevice } from "./device.ts";
import { Joining } from "./Joining.tsx";
import { Saving, Unreadable, Welcome } from "./Welcome.tsx";

const isOpen = (device: Mine): device is Opened => device.owner !== undefined;

export function App() {
  const device = useDevice();
  return (
    <main>
      <h1>Passkey vault</h1>
      {device === undefined ? (
        <Welcome />
      ) : device === "unreadable" ? (
        <Unreadable />
      ) : isOpen(device) ? (
        <AccountPage key={device.owner.address} device={device} />
      ) : device.joins ? (
        <Joining device={device} />
      ) : (
        <Saving device={device} />
      )}
    </main>
  );
}
