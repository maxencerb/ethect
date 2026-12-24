import type { Wallets } from "@ethect/core";
import { Asking } from "./Asking.tsx";

interface Props {
  readonly wallets: ReadonlyArray<Wallets.Wallet>;
  /** The id of the wallet that is being asked. */
  readonly asked: string | undefined;
  readonly error: string;
  readonly onPick: (wallet: Wallets.Wallet) => void;
  readonly onCancel: () => void;
  readonly onClose: () => void;
}

/** The list, or what the wallet that was picked waits for. */
export function Picker({ wallets, asked, error, onPick, onCancel, onClose }: Props) {
  const wallet = wallets.find(({ id }) => id === asked);
  // Inside a wallet there is one to connect: the one around the page.
  const hosts = wallets.filter(({ host }) => host);
  return (
    <dialog ref={(dialog) => dialog?.showModal()} onClose={onClose}>
      <header>
        <h2>{wallet ? wallet.name : "Connect a wallet"}</h2>
        <button onClick={onClose}>Close</button>
      </header>
      {wallet ? (
        <>
          <Asking wallet={wallet} connecting />
          <button onClick={onCancel}>Back</button>
        </>
      ) : (
        (hosts.length > 0 ? hosts : wallets).map((wallet) => (
          <button key={wallet.id} onClick={() => onPick(wallet)}>
            {wallet.icon && <img src={wallet.icon} alt="" />}
            {wallet.name}
          </button>
        ))
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
