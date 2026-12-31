/**
 * Deposits: ether, ERC-20 tokens and calls, from the chain an OP Stack chain settles on. Each is
 * a call for the L1, which `Tx.send` takes. It becomes a transaction of the L2 whose hash is
 * known from the receipt of the L1. That hash holds the hash of the block of the L1: a few
 * confirmations there make sure the block stays, and the L2 waits for as many anyway.
 *
 * ```ts
 * const sent = yield* Tx.send(Deposit.ether(base, { to, value }), { confirmations: 5 }).pipe(
 *   Transport.on(mainnet),
 * )
 * const [arrived] = yield* Deposit.wait(Deposit.of(base, sent)).pipe(Transport.on(base))
 * ```
 */
import { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Chain from "../chain/Chain.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import { TransportError } from "../errors/TransportError.ts";
import { ask } from "../internal/ask.ts";
import { isOf } from "../internal/isOf.ts";
import { merge } from "../internal/merge.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { call as ethCall } from "../rpc/namespaces/eth/execution.ts";
import type { TransactionError } from "../crypto/errors.ts";
import { getTransactionByHash } from "../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../transport/Transport.ts";
import { limited, timedOut } from "../tx/limited.ts";
import { Options, value as sending } from "../tx/options.ts";
import type * as Tx from "../tx/Tx.ts";
import { besideSend } from "../tx/unsent.ts";
import { waitedFor } from "../tx/wait.ts";
import { bridgeERC20To, TOKEN_GAS, TRANSFER_GAS } from "./bridge.ts";
import { describe as described } from "./deposit/describe.ts";
import { DepositMissing, DepositUndelivered } from "./deposit/errors.ts";
import { parse as parsed } from "./deposit/parse.ts";
import { type Transaction, transactions as derived } from "./deposit/transactions.ts";
import { again, FailedRelayedMessage, type Retry, runs, successfulMessages } from "./messenger.ts";
import type { Moved } from "./moved.ts";
import * as Portal from "./OptimismPortal.ts";
import { L2_MESSENGER } from "./predeploys.ts";

export { DepositMissing as Missing, DepositUndelivered as Undelivered };
export type { Moved, Retry, Transaction };

/** Ether to deposit. */
export interface Ether {
  /**
   * Who receives it on the L2. It is asked for: a contract does not have the same address on
   * both chains, and what is sent to the wrong one is lost.
   */
  readonly to: Address.Address;
  readonly value: bigint;
  /** The gas bought for the L2. Default 100,000. */
  readonly gas?: bigint;
  readonly data?: undefined;
}

/** A call to make on the L2. */
export interface Message {
  readonly to: Address.Address;
  readonly data: Hex.Hex;
  /** The gas bought for the L2. Nothing on the L1 can estimate it, so it is asked for. */
  readonly gas: bigint;
  /** The ether that goes with it. Default none. */
  readonly value?: bigint;
}

/** An ERC-20 token to deposit. */
export interface Token {
  /** The token on the L1. */
  readonly token: Address.Address;
  /**
   * The same token on the L2. A wrong one gives nothing: `MintableErc20(remoteToken).remoteToken()`
   * says which token of the L1 it stands for.
   */
  readonly remoteToken: Address.Address;
  /** Who receives it on the L2. */
  readonly to: Address.Address;
  readonly amount: bigint;
  /** The gas bought for the L2. Default 200,000. */
  readonly gas?: bigint;
  /** Written in the events of the deposit on both chains. The receiver is not called with it. */
  readonly data?: Hex.Hex;
}

/**
 * The call that deposits ether to `chain`, or that makes a call there. It is for the chain
 * `chain` settles on, and carries the ether.
 *
 * ```text
 * service   none: `Tx.send` sends it, on the L1
 * RPC       none
 * ```
 */
export const ether = (
  chain: Chain.OpStack,
  { to, value = 0n, gas = TRANSFER_GAS, data = "0x" }: Ether | Message,
): Call.Write<void, Portal.DepositError, "payable"> =>
  Portal.depositTransaction(to, value, gas, false, data)
    .at(chain.opStack.portal)
    .pipe(sending(value));

/**
 * The call that deposits an ERC-20 token to `chain`. It is for the chain `chain` settles on. The
 * bridge takes the token from the sender, who allows it first:
 * `Erc20(token).approve(chain.opStack.l1StandardBridge, amount)`.
 *
 * ```text
 * service   none: `Tx.send` sends it, on the L1
 * RPC       none
 * ```
 */
export const erc20 = (
  chain: Chain.OpStack,
  { token, remoteToken, to, amount, gas = TOKEN_GAS, data = "0x" }: Token,
): Call.Write<void> =>
  bridgeERC20To(token, remoteToken, to, amount, gas, data).at(chain.opStack.l1StandardBridge);

/**
 * The transactions of `chain` that logs of the L1 create, those of ERC-20 tokens included: the logs
 * of a receipt, or of several, as a list of calls gives. They are the `Tx.Transactions` of the L2:
 * `Deposit.wait` waits for them, and `Tx.toJson` stores them. Logs with no deposit to `chain` give
 * no hash, and the wait for none fails: a transaction that deposited nothing looks like this.
 *
 * ```text
 * service   none
 * RPC       none: the hashes are computed from the logs
 * ```
 */
export const of = (
  chain: Chain.OpStack,
  from: { readonly logs: Receipt.Receipt["logs"] },
): Tx.Transactions => {
  const deposits = transactions(chain, from);
  return {
    _tag: "Transactions",
    hashes: deposits.map(({ hash }) => hash),
    // on the L2 a deposit of a contract comes from another address than the contract's
    from: deposits[0]?.from ?? Address.zero,
    chainId: chain.id,
  };
};

/**
 * The same transactions in full, as the node of the L2 gives them once they are there. For what
 * derives an L2 itself, as a local one that takes its deposits from a fork, and for a page that
 * shows one before it arrives. `serialized` holds the bytes the hash is of.
 *
 * ```text
 * service   none
 * RPC       none: they are computed from the logs
 * ```
 */
export const transactions: (
  chain: Chain.OpStack,
  from: { readonly logs: Receipt.Receipt["logs"] },
) => ReadonlyArray<Transaction> = derived;

/**
 * Reads the bytes of a deposit transaction, type `0x7e`: those of a batch, of
 * `debug_getRawTransaction`, or the `serialized` of {@link transactions}.
 *
 * ```ts
 * const { from, to, mint, hash } = yield* Deposit.parse(raw);
 * ```
 *
 * ```text
 * service   none: it is arithmetic
 * RPC       none
 * ```
 *
 * Bytes written another way than a node writes them are refused, as `Transaction.parse` refuses
 * them. Nobody signs a deposit: the bytes alone do not prove that `from` sent it, nor that it is
 * on the chain. Ask the L2 for the transaction of this `hash`.
 */
export const parse = (raw: Hex.Hex): Effect.Effect<Transaction, TransactionError> =>
  Effect.fromResult(parsed(raw));

/**
 * What each deposit of a receipt moves: ether, a token, or a message. It is in the order of the
 * hashes of {@link of}, and says who a transfer started elsewhere was for.
 *
 * A token and its amount are what the bridge of `chain` wrote in its events. A message that only
 * looks like one of the bridge is a `Message`.
 *
 * ```text
 * service   none
 * RPC       none: it is read in the logs
 * ```
 */
export const describe: (
  chain: Chain.OpStack,
  from: { readonly logs: Receipt.Receipt["logs"] },
) => ReadonlyArray<Moved> = described;

/** The messages that failed in a transaction of the L2. */
const failedIn = ({ logs }: Receipt.Receipt) =>
  Ev.decode(
    FailedRelayedMessage,
    logs.filter(({ address }) => address === L2_MESSENGER),
  );

/** Whether a message was run again since it failed, and succeeded. */
const wentThrough = (messageHash: Hash.Hash) =>
  Fn.encodeCall(successfulMessages(messageHash)).pipe(
    // a hash that came from a log is one that can be written
    Effect.orDie,
    Effect.flatMap((input) => ask(ethCall({ to: L2_MESSENGER, input }, "latest"))),
    // a word that holds a boolean
    Effect.map((answer) => answer.endsWith("1")),
  );

/** Fails when a message that came with a deposit failed on the L2, and did not go through since. */
const delivered = Effect.fnUntraced(function* (receipts: ReadonlyArray<Receipt.Receipt>) {
  for (const { msgHash: messageHash } of receipts.flatMap(failedIn)) {
    if (yield* wentThrough(messageHash)) continue;
    return yield* new DepositUndelivered({ messageHash, receipts });
  }
});

/**
 * Waits for deposits to be in a block of the L2, as deep as asked, and gives their receipts.
 * The transport is the one of the L2: `Transport.on(base)`.
 *
 * It is `Tx.wait` without `Tx.Dropped`, and with `Tx.Lost` only once a `timeout` is over. A deposit
 * is in a block of the L1: the L2 has to include it, however long its node says nothing of the hash.
 * That holds as long as the block does. If the L1 replaces it, the hash is another one and this waits
 * for ever: ask for 5 confirmations of the deposit first. The L2 takes the blocks of the L1 later
 * than that, so no time is lost.
 *
 * It fails when the deposit did not do what it was for:
 *
 * - `Tx.Reverted`: the call reverted on the L2. Its ether is there, at the address that sent it.
 * - `Deposit.Undelivered`: a token, or ether sent over the bridge, was not given on the L2. The
 *   bridge of the L1 holds the token, and the messenger of the L2 the ether: {@link retry} asks for
 *   it again. Once that worked, the same wait succeeds.
 * - `Deposit.Missing`: there is nothing to wait for.
 *
 * `Tx.isOutcome` is true for the three. After any other failure, wait again: the node did not
 * answer. `Transport.UnknownChain` is the exception. The program runs this on another chain than
 * the L2, and no waiting ends that.
 *
 * ```text
 * service   Transport, of the L2
 * RPC       eth_getTransactionReceipt first, then at each head of Block.watch. eth_call when a
 *           message failed there: whether it went through since
 * ```
 */
export const wait = <const Errors extends ReadonlyArray<new (value: any) => unknown> = readonly []>(
  deposits: Tx.Transactions,
  options?: Tx.WaitOptions<Errors>,
): Effect.Effect<
  ReadonlyArray<Receipt.Receipt>,
  | Tx.Reverted<InstanceType<Errors[number]>>
  | DepositMissing
  | DepositUndelivered
  | Tx.Lost
  | Tx.Unsupported
  | Transport.UnknownChain
  | Transport.Error,
  Transport.Transport
> => {
  if (deposits.hashes.length === 0) {
    return Effect.fail(new DepositMissing({ chainId: deposits.chainId }));
  }
  return Effect.flatMap(Options, ({ confirmations, timeout }) => {
    const asked: Tx.WaitOptions<Errors> = merge({ confirmations, timeout }, options);
    // one limit for all of them: each starts again when nobody knows of the deposit
    const waiting: Effect.Effect<any, any, any> = waitedFor(deposits, asked).pipe(
      Effect.tap(delivered),
      Effect.retry({ while: ({ _tag }) => _tag === "TxDropped" || _tag === "TxLost" }),
    );
    return limited(waiting, asked.timeout, ({ receipts }) =>
      Effect.fail(timedOut({ left: deposits, receipts })),
    );
  }).pipe(besideSend);
};

/**
 * The call that runs again the message of a deposit that failed on the L2, for the L2: the
 * transaction that failed is read there, and its message is given to the messenger as it was. It is
 * checked to be that message: a node that says another call is not believed. Anyone can send it, and
 * what it gives goes to who the deposit was for.
 *
 * It is sent with its `fields`: `Tx.send(call, { fields })`. The gas has to be said, and is twice
 * what the deposit bought, up to the most a transaction may have, 2^24. With too little, the
 * messenger succeeds and the message fails again, so that no estimate finds it. {@link wait} says
 * whether it worked.
 *
 * ```text
 * service   Transport, of the L2
 * RPC       eth_getTransactionByHash
 * ```
 */
export const retry: (
  undelivered: DepositUndelivered,
) => Effect.Effect<Retry, Transport.Error, Transport.Transport> = Effect.fnUntraced(function* ({
  messageHash,
  receipts,
}) {
  const failed = receipts.find((receipt) =>
    failedIn(receipt).some(({ msgHash }) => msgHash === messageHash),
  );
  const hash = failed?.transactionHash;
  const found = hash === undefined ? null : yield* ask(getTransactionByHash(hash));
  const isIt =
    found?.to === L2_MESSENGER && isOf(hash!, found.hash) && runs(found.input ?? "0x", messageHash);
  if (!isIt || !found.input || !found.gas) {
    return yield* new TransportError({
      reason: { _tag: "MalformedResponse", body: null },
      message: `The node has no transaction ${hash} to the messenger, in which the message ${messageHash} failed: ask a node of the L2 the deposit went to`,
    });
  }
  return again(L2_MESSENGER, found.input, found.gas);
}, besideSend);
