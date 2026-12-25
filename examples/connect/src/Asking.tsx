import { Option } from "effect";
import { QRCodeSVG } from "qrcode.react";
import type { Wallets } from "@ethect/core";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { WalletConnect } from "@ethect/walletconnect";
import { run } from "./ethect.ts";
import { useStream } from "./hooks.ts";

interface Props {
  readonly wallet: Pick<Wallets.Wallet, "id" | "name">;
  /** It is asked for its accounts, and not for a signature. */
  readonly connecting?: boolean;
}

/** The wallets a phone can open: choose the few your users have. */
const apps = [
  { name: "MetaMask", url: "https://metamask.app.link" },
  { name: "Rainbow", url: "https://rnbwapp.com" },
];
const isPhone = matchMedia("(pointer: coarse)").matches;

/** What the user has to do for the wallet that is asked: scan, click, or look at it. */
export function Asking({ wallet, connecting }: Props) {
  const code = Option.getOrUndefined(useStream(WalletConnect.code, Option.none()));
  const blocked = Option.getOrUndefined(useStream(CoinbaseWallet.blocked, Option.none()));
  if (code && isPhone) {
    return apps.map(({ name, url }) => (
      <a key={name} href={WalletConnect.link(url, code.uri)}>
        Open {name}
      </a>
    ));
  }
  if (code) {
    return (
      <>
        <a href={code.uri} aria-label="Open a wallet of this device">
          <QRCodeSVG value={code.uri} size={256} marginSize={2} />
        </a>
        <p>Scan this with the wallet of your phone</p>
      </>
    );
  }
  if (blocked) return <button onClick={() => run(blocked.open)}>Open Coinbase Wallet</button>;
  // The code takes a moment to be made.
  if (connecting && wallet.id === WalletConnect.id) return <p role="status">One moment…</p>;
  return <p role="status">Confirm in {wallet.name}</p>;
}
