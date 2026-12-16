/**
 * How calls are sent, said around what sends them: `Tx.send(calls).pipe(Tx.confirmations(2))`.
 * What is said holds for every send inside, one send or a whole program. Each word is also a
 * key of the verb's second argument, which wins. A key given as `undefined`, piped or as an
 * argument, is not set: what is said further out holds.
 */
import { Context, Effect } from "effect";
import { Write } from "../contract/internal/bound.ts";
import type * as Call from "../call/Call.ts";
import type * as Address from "../primitives/Address.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import type { Fields, SendOptions } from "./Tx.ts";

const none: SendOptions = {};

/** What was said of sending, around whoever sends. */
export const Options: Context.Reference<SendOptions> = Context.Reference<SendOptions>(
  "@ethect/core/Tx/Options",
  { defaultValue: () => none },
);

/**
 * What is said nearer, over what is said further out. A key given as `undefined` is not set:
 * what is said further out holds.
 */
export const merge = <O extends SendOptions>(further: SendOptions, nearer: O | undefined): O => {
  const merged: Record<string, unknown> = { ...further };
  for (const [key, option] of Object.entries(nearer ?? {})) {
    if (option !== undefined) merged[key] = option;
  }
  return merged as O;
};

const said =
  (more: SendOptions) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(effect, Options, (options) => merge(options, more));

/**
 * How deep the transactions sent inside must be before a send gives their receipts: a number,
 * `"safe"` or `"finalized"`. The key `confirmations` of `Tx.send` and `Tx.wait`.
 */
export const confirmations = (depth: number | "safe" | "finalized") =>
  said({ confirmations: depth });

/** How the calls sent inside are grouped into signatures: the key `batch` of `Tx.send` and `Tx.plan`. */
export const batch = (mode: "auto" | "atomic" | "never") => said({ batch: mode });

/** The account that sends inside: the key `from` of `Tx.send`, `Tx.plan` and `Tx.submit`. */
export const from = (account: Address.Address) => said({ from: account });

/** The EIP-5792 capabilities asked of the wallet inside: the key `capabilities` of `Tx.send` and `Tx.submit`. */
export const capabilities = (asked: WalletCapabilities.Request) => said({ capabilities: asked });

/**
 * Transaction fields for what is sent inside, nonce, gas and fees: what is set is not
 * estimated. The key `fields` of `Tx.send` and `Tx.submit`.
 */
export const fields = (set: Fields | ReadonlyArray<Fields>) => said({ fields: set });

/**
 * The call, with ether: only the call of a payable function takes some. It changes the call,
 * so it is piped before the verb: `Weth(WETH).deposit().pipe(Tx.value(wei), Tx.send)`.
 */
export const value =
  (wei: bigint) =>
  <A, E, F>(call: Call.Write<A, E, "payable", F>): Call.Write<A, E, "payable", F> =>
    new Write(call.to, call.data, wei) as never;
