import { Effect } from "effect";
import { type Chain, Connection } from "@ethect/core";
import { WalletUi } from "@ethect/ui";

/** Asks the wallet to go to another network, and offers one that it lacks. */
export const move = Effect.fnUntraced(function* (chain: Chain.Chain) {
  yield* WalletUi.connect;
  yield* Connection.switchChain(chain);
});
