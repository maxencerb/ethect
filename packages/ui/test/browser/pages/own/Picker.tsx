import { useState } from "react";
import { Headless, type WalletUi } from "@ethect/ui";
import { codes, run, useLatest } from "./ui.ts";

const system = Headless.systemOf(navigator); // a phone opens an app

export const Picker = ({ state }: { readonly state: WalletUi.State }) => {
  const code = useLatest(codes, null);
  const [picked, setPicked] = useState<string>();
  const screen = Headless.screenOf(state, picked, { system });
  const { action } = screen;
  const go = (id?: string) => {
    setPicked(id);
    run((ui) => (id === undefined ? ui.leave : ui.pick(id)));
  };
  return (
    <section>
      <h2>{screen.title}</h2>
      <p role="status">{screen.text}</p>
      {screen.wallets.map(({ icon, id, name }) => (
        <button key={id} onClick={() => go(id)}>
          <img src={icon} width={32} alt="" /> <bdi>{name}</bdi>
        </button>
      ))}
      {screen.code && code && <img src={Headless.qr(code.uri)} width={320} alt="QR code" />}
      {action && (
        <button disabled={!action.isReady} onClick={() => run(() => action.run)}>
          {action.text}
        </button>
      )}
      {screen.wallet && <button onClick={() => go()}>Back</button>}
    </section>
  );
};
