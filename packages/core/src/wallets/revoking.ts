import { Effect } from "effect";
import * as RpcWallet from "../rpc/namespaces/Wallet.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import { over } from "./connection/wallet.ts";
import type { Wallet } from "./service.ts";

/** A wallet answers in a few milliseconds, or never: some do not know the method and say nothing. */
const PATIENCE = "1 second";

/**
 * The same wallet, which also forgets the page when `Connection.disconnect` ends its connection:
 * the next `Connection.connect` asks the user again. For `Wallets.map`:
 *
 * ```ts
 * Wallets.browser.pipe(Wallets.map(Wallets.revoking))
 * ```
 *
 * ```text
 * service   none
 * RPC       wallet_revokePermissions({ eth_accounts: {} }), one second at most, then the wallet's
 *           own `disconnect`
 * ```
 *
 * It never fails. A wallet that does not know the method, that answers an error or that does not
 * answer is disconnected all the same, and may keep the permission. Only a wallet this page has
 * asked for its provider is asked: one that opens a session for it opens none to end it.
 */
export const revoking = (wallet: Wallet): Wallet => {
  let given: Eip1193.Provider | undefined;
  const revoke = Effect.suspend(() =>
    given === undefined
      ? Effect.void
      : over(given)(RpcWallet.revokePermissions({ eth_accounts: {} })),
  );
  return {
    ...wallet,
    provider: Effect.tap(wallet.provider, (provider) =>
      Effect.sync(() => {
        given = provider;
      }),
    ),
    // Rainbow gives the permission back and answers an error: what comes back says nothing.
    disconnect: Effect.andThen(
      Effect.ignoreCause(Effect.timeout(revoke, PATIENCE)),
      wallet.disconnect ?? Effect.void,
    ),
  };
};
