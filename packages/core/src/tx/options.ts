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
import { merge } from "../internal/merge.ts";

const none: SendOptions = {};

/** What was said of sending, around whoever sends. */
export const Options: Context.Reference<SendOptions> = Context.Reference<SendOptions>(
  "@ethect/core/Tx/Options",
  { defaultValue: () => none },
);

const said =
  (more: SendOptions) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(effect, Options, (options) => merge(options, more));

/**
 * Option: how deep the transactions sent inside must be before a send gives their receipts: a
 * number, `"safe"` or `"finalized"`. The key `confirmations` of `Tx.send` and `Tx.wait`.
 */
export const confirmations = (depth: number | "safe" | "finalized") =>
  said({ confirmations: depth });

/**
 * Option: how the calls sent inside are grouped into signatures: the key `batch` of `Tx.send` and
 * `Tx.plan`.
 */
export const batch = (mode: "auto" | "atomic" | "never") => said({ batch: mode });

/**
 * Option: the account that sends inside: the key `from` of `Tx.send`, `Tx.plan` and `Tx.submit`.
 */
export const from = (account: Address.Address) => said({ from: account });

/**
 * Option: the EIP-5792 capabilities asked of the wallet inside: the key `capabilities` of `Tx.send`
 * and `Tx.submit`.
 */
export const capabilities = (asked: WalletCapabilities.Request) => said({ capabilities: asked });

/**
 * Option: the transaction fields for what is sent inside, nonce, gas and fees: what is set is not
 * estimated. The key `fields` of `Tx.send` and `Tx.submit`.
 */
export const fields = (set: Fields | ReadonlyArray<Fields>) => said({ fields: set });

/**
 * Option: the ether sent with a call. Only the call of a payable function takes some, or the
 * deployment of a payable constructor. It changes the call, so it is piped before the verb:
 * `Weth(WETH).deposit().pipe(Tx.value(wei), Tx.send)`.
 */
export const value =
  (wei: bigint) =>
  <C extends Call.Write<any, any, "payable", any> | Call.Creation<any, "payable", any>>(
    call: C,
  ): C =>
    new Write(call.to, call.data, wei) as never;
