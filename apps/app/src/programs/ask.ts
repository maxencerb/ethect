import { Effect } from "effect";
import { type Chain, Signer } from "@ethect/core";
import { WalletUi } from "@ethect/ui";

/** Asks the wallet what it can do on each network. Its owner is not asked. */
export const ask = Effect.fnUntraced(function* (
  chains: ReadonlyArray<Chain.Chain>,
) {
  const { wallet } = yield* WalletUi.connect;
  const answers = yield* Effect.forEach(
    chains,
    (chain) => Signer.capabilities({ chainId: chain.id }),
    { concurrency: "unbounded" },
  );
  return { wallet, answers };
});
