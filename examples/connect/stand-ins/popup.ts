// The window of Coinbase Wallet: it passes on what the page and `TestCoinbase` say to each other.
import * as Bytes from "./bytes.ts";

const page = window.opener as Window;
const wallet = new WebSocket(`ws://${location.host}/__stand-ins/popup`);
addEventListener("message", ({ data }) => wallet.send(Bytes.write(data)));
wallet.addEventListener("message", ({ data }) => {
  const message = Bytes.read(data) as { readonly event?: string };
  page.postMessage(message, location.origin);
  if (message.event === "PopupUnload") window.close();
});
