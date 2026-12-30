import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Query } from "effect/ui";
import { Address, Call, Transport } from "@ethect/core";
import type { State } from "./data.ts";
import { readOf } from "./look/account.ts";
import { orUnavailable, Unavailable } from "./unavailable.ts";

/**
 * Waits until the page is seen. While somebody says yes in the app of their wallet, a phone may drop what the
 * page asks and not say it: it would then wait for that answer as they are back.
 */
const seen = Effect.flatMap(Query.Visibility, (page) =>
  Effect.callback<void>((resume) => {
    if (page.get()) return resume(Effect.void);
    const stop = page.subscribe((isSeen) => {
      if (!isSeen) return;
      stop();
      resume(Effect.void);
    });
    return Effect.sync(stop);
  }),
);

/**
 * What an account has on a network of the app, in wei, of the currency that pays for gas. It is read while a
 * component shows it and the page is seen: as either begins, and every 15 seconds. The components of a mount
 * share one answer, those of your own too:
 *
 * ```ts
 * queries: {
 *   balance: {
 *     query: WalletUi.GetBalance,
 *     args: ({ props }) => ({ address: props.payer, chainId: 1 }),
 *     dropPrevious: true, // what one account has is not what another one does
 *   },
 * },
 * ```
 *
 * To read it as a payment is over: `invalidates: () => [WalletUi.GetBalance]` in the Command that pays. A
 * program on a page with the tag runs `WalletUi.GetBalance.invalidate()`.
 */
export class GetBalance extends Query.Service<GetBalance>()("@ethect/ui/GetBalance", {
  args: { address: Address.wireSchema, chainId: Schema.Number },
  success: Schema.BigInt,
  error: Unavailable,
  // the last one is shown, and another one is read at once
  staleTime: 0,
  refetchInterval: "15 seconds",
  // no node is asked on a server, for the first HTML
  server: false,
}) {
  static readonly layer = this.toLayer(({ address, chainId }) =>
    Effect.andThen(seen, Call.balance(address)).pipe(Transport.on(chainId), orUnavailable),
  );
}

/** What it is read with, for the account that is shown. */
export const balanceArgs = (state: State) => {
  const account = readOf(state);
  return account && { address: account.address, chainId: account.chainId };
};

/**
 * What is known of it: the last one that was read, also once a node fails. `undefined` before the first
 * answer, and `null` when that is a failure.
 */
export const weiOf = (balance: Query.Result<typeof GetBalance>): bigint | null | undefined =>
  AsyncResult.getOrElse(balance, () => (AsyncResult.isFailure(balance) ? null : undefined));
