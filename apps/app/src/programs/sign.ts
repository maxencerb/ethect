import { Effect } from "effect";
import { Signer } from "@ethect/core";
import { WalletUi } from "@ethect/ui";

/** What the wallet shows. The server has the same text, and is not told it. */
export const TEXT = `I try a wallet on connect.ethect.dev, and this account is mine.

This signature costs nothing and allows nothing.`;

/** Has the text signed. With nobody connected, they pick a wallet first. */
export const sign = Effect.gen(function* () {
  const { accounts } = yield* WalletUi.connect;
  const [address] = accounts;
  const signature = yield* Signer.signMessage(TEXT, {
    from: address,
    timeout: "5 minutes",
  });
  return { address, signature };
});
