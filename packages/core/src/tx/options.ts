/**
 * How calls are sent, said around what sends them: `Tx.send(calls).pipe(Tx.confirmations(2))`.
 * What is said holds for every send inside, one send or a whole program. Each word is also a
 * key of the verb's second argument, which wins. A key given as `undefined`, piped or as an
 * argument, is not set: what is said further out holds.
 */
import { Context, type Duration, Effect } from "effect";
import { Write } from "../contract/internal/bound.ts";
import type * as Call from "../call/Call.ts";
import { type Delegating as Request, delegating } from "../delegation/request.ts";
import type * as Address from "../primitives/Address.ts";
import type * as WalletCapabilities from "../rpc/shapes/wallet/WalletCapabilities.ts";
import { Authorizer } from "../signer/service.ts";
import type { Fields, SendOptions } from "./Tx.ts";
import { merge } from "../internal/merge.ts";

const none: SendOptions = {};

/**
 * Reference: what was said of sending, around whoever sends, for a sending verb of one's own over
 * `Signer.Sender`. The verbs of `Tx` read it themselves, each the keys of its step.
 *
 * A signer can read it too. The request it gets carries `maxGasPrice` and `maxFee` only when its
 * `capsFees` says yes: another one would send at any price.
 */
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
 * Option: a send inside gets its receipt in the answer of the node, when it is mined `within` that
 * long, 5 seconds by default. The key `sync` of `Tx.send`. It is for `Tx.send` alone, which waits
 * anyway: `Tx.submit` gives its pending as soon as the node has the transaction. And for a signer
 * that signs here, whose bytes go to the node: with a `Tx.Broadcast` of one's own, that is called.
 *
 * ```text
 * RPC   eth_sendRawTransactionSync(raw, within), in the place of eth_sendRawTransaction and of the
 *       first eth_getTransactionReceipt. Of several transactions, for the last one: the receipts of
 *       the others are asked for once it is mined. Then eth_getBlockByNumber: does the chain have
 *       the block of each?
 * ```
 */
export const sync = (within: Duration.Input = "5 seconds") => said({ sync: within });

/**
 * Option: how long each send, submit, wait, `Tx.speedUp` and `Tx.cancel` inside may take: the
 * key `timeout` of each. Around a program with three sends, it is three limits.
 *
 * Giving up takes nothing back. The failure says what may have left: a `Signer.Error` `TimedOut` when
 * nothing did, else a `Tx.Lost` `TimedOut`, or a `Tx.Partial`. `Tx.cancel` takes the place of what a
 * key sent. An `Effect.timeout` around a send says none of that.
 */
export const timeout = (limit: Duration.Input) => said({ timeout: limit });

/**
 * Option: the most that a send inside takes in fees, in wei. The key `maxFee` of `Tx.send`,
 * `Tx.estimate`, `Tx.speedUp`, `Tx.cancel` and `UserOperation.prepare`. `Signer.signTransaction`
 * inside keeps it too. Around a program with three sends, it is three maxima.
 *
 * ```ts
 * const { maxFee } = yield* Tx.estimate(call); // show it, then hold the send to it
 * yield* Tx.send(call, { maxFee });
 * ```
 *
 * It counts the gas limit at the cap, blobs, and all the calls of a list together. The cap that is
 * picked here is lowered to what fits, and may wait there. When the base fee does not fit, or what
 * `fields` set does not, nothing is signed: a `Signer.Error` `FeeTooHigh`. A list that goes in
 * several transactions, one after the other, has for the next one what the receipts leave.
 *
 * It says nothing of the `value` of the calls, of a token that a paymaster takes, or of what a chain
 * of the OP Stack charges for the data on Ethereum: `Fee.estimate` of `@ethect/core/op-stack` has
 * that. Bytes that `Tx.sendOnce` kept leave at the fee they have. A wallet picks its own fees: with
 * one the send fails with `Tx.Unsupported`, and nothing is asked of it.
 */
export const maxFee = (wei: bigint) => said({ maxFee: wei });

/**
 * Option: the most a send inside pays for a unit of gas, tip included, in wei. The key
 * `maxGasPrice` of `Tx.send`, `Tx.estimate`, `Tx.speedUp`, `Tx.cancel` and `UserOperation.prepare`.
 * `Signer.signTransaction` inside keeps it too.
 *
 * With a base fee above it nothing new is signed, and the send fails with a `Signer.Error`
 * `GasPriceTooHigh`. So does a fee above it that the program gave, in `fields` or in the `fees` of a
 * `Tx.speedUp`. A raise with no `fees` is held under it, and may wait there.
 *
 * It is for what a call signs: bytes that `Tx.sendOnce` kept from an earlier call leave at the fee
 * they have. `Tx.cancel` without a maximum takes their place.
 *
 * It says nothing of the amount of gas, or of what blobs cost: {@link maxFee} does. It takes a
 * signer that picks its fees here: a key, or a smart account. With a wallet the send fails with
 * `Tx.Unsupported`, and nothing is asked of it.
 */
export const maxGasPrice = (wei: bigint) => said({ maxGasPrice: wei });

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
export const capabilities = (asked: WalletCapabilities.Asked) => said({ capabilities: asked });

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

/**
 * What `Tx.delegate` said, for the account and the chain of a submit. It is no key of the
 * options: an option cannot change what a verb requires, and this one needs an `Authorizer`.
 */
export const Delegating: Context.Reference<
  ((account: Address.Address, chainId: number) => Request) | undefined
> = Context.Reference<((account: Address.Address, chainId: number) => Request) | undefined>(
  "@ethect/core/Tx/Delegating",
  { defaultValue: () => undefined },
);

/**
 * Has the account that sends take the code of the contract at `address` in the same transaction,
 * before its calls run (EIP-7702). It replaces the contract the account runs, whatever it is, and
 * stays even when the calls revert, until replaced or revoked. It is piped after one send or
 * one submit: of several transactions, the first carries it. Piped after
 * `Signer.signTransaction`, it is in the transaction that is signed, and after `Tx.simulate`, the
 * calls run on an account that has the code.
 *
 * If the node reports no contract at `address`, a send fails with `Tx.NoContract` before anything
 * is signed. If the node does not answer, the send goes on. The zero address stops delegation,
 * as `Delegation.revoke` does.
 *
 * Without a call there is no transaction, and nothing carries it: `Delegation.set` sends one that
 * does nothing else.
 *
 * It needs a signer with a key: a wallet is no `Authorizer`, and signs no authorization a page
 * suggests.
 *
 * ```text
 * service   Authorizer, with what the send needs
 * RPC       what the send asks, its gas asked twice: with the authorization and without it.
 *           eth_getCode of the contract, the first time
 * ```
 */
export const delegate =
  (address: Address.Address) =>
  <A, E, R>(send: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | Authorizer> =>
    Authorizer.use((authorizer) =>
      Effect.provideService(send, Delegating, delegating(authorizer, address)),
    );
