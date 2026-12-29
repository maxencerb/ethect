import { Effect } from "effect";
import { Transport, Tx } from "@ethect/core";
import { WalletUi } from "@ethect/ui";

/** Has the account pay 0 to itself, on the network that its wallet is on. */
export const send = Effect.gen(function* () {
  const { accounts, chainId } = yield* WalletUi.connect;
  const [from] = accounts;
  const pending = yield* Tx.submit(
    { to: from, value: 0n },
    { from, timeout: "5 minutes" },
  ).pipe(Transport.on(chainId));
  return { pending, chainId };
});
