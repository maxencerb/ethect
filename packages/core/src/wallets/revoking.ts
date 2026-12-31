import { Effect } from "effect";
import * as RpcWallet from "../rpc/namespaces/Wallet.ts";
import { over } from "../signer/wallet/link.ts";
import type * as Eip1193 from "../transport/Eip1193.ts";
import type { Wallet } from "./service.ts";

/**
 * A wallet answers in a few milliseconds, or never: some do not know the method and say nothing.
 */
const PATIENCE = "1 second";

/**
 * The same wallet, asked to forget the page when `Connection.disconnect` ends its connection.
 * If it does, the next `Connection.connect` asks the user again. It is the `forget` of the wallet, which
 * another wallet picked in its place does not run. For `Wallets.map`:
 *
 * ```ts
 * Wallets.browser.pipe(Wallets.map(Wallets.revoking))
 * ```
 *
 * ```text
 * service   none
 * RPC       wallet_revokePermissions({ eth_accounts: {} }), one second to answer. The wallet's own
 *           `disconnect` runs at the same time
 * ```
 *
 * It never fails. A wallet that does not know the method, that answers an error or that does not
 * answer is disconnected all the same, and may keep the permission. A connection stored by an
 * earlier visit can be left before its wallet was asked anything: the wallet's `provider` is then
 * run for the request, within the same second.
 */
export const revoking = (wallet: Wallet): Wallet => {
  let given: Eip1193.Provider | undefined;
  const revoke = Effect.suspend(() =>
    given === undefined ? wallet.provider : Effect.succeed(given),
  ).pipe(
    Effect.flatMap((provider) => over(provider)(RpcWallet.revokePermissions({ eth_accounts: {} }))),
    Effect.timeout(PATIENCE),
    // Rainbow gives the permission back and answers an error: what comes back says nothing.
    Effect.ignoreCause,
  );
  return {
    ...wallet,
    provider: Effect.tap(wallet.provider, (provider) =>
      Effect.sync(() => {
        given = provider;
      }),
    ),
    forget:
      wallet.forget === undefined
        ? revoke
        : Effect.all([revoke, wallet.forget], { concurrency: "unbounded", discard: true }),
  };
};
