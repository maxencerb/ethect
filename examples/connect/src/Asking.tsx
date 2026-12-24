import { QRCodeSVG } from "qrcode.react";
import { CoinbaseWallet } from "@ethect/core/coinbase";
import { WalletConnect } from "@ethect/walletconnect";
import { run, useStream } from "./ethect.ts";

/** The wallets a phone can open: choose the few your users have. */
const apps = [
  { name: "MetaMask", url: "https://metamask.app.link" },
  { name: "Rainbow", url: "https://rnbwapp.com" },
];
const isPhone = matchMedia("(pointer: coarse)").matches;

/**
 * What the user has to do for `wallet`, the name of the one that is asked: scan, click, or look at
 * it. Render it before the click, with no name: a popup is only held back for a page that listens.
 */
export function Asking({ wallet }: { readonly wallet: string | undefined }) {
  const code = useStream(WalletConnect.code, undefined);
  const blocked = useStream(CoinbaseWallet.blocked, undefined);
  if (!wallet) return null;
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
        <QRCodeSVG value={code.uri} size={256} marginSize={2} />
        <p>Scan this with the wallet of your phone</p>
      </>
    );
  }
  if (blocked) return <button onClick={() => run(blocked.open)}>Open Coinbase Wallet</button>;
  return <p role="status">Confirm in {wallet}</p>;
}
