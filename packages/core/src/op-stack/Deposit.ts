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
import * as Bytes from "../crypto/bytes.ts";
import * as Rlp from "../crypto/Rlp.ts";
import { TransportError } from "../errors/TransportError.ts";
import { ask } from "../internal/ask.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import { call as ethCall } from "../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../transport/Transport.ts";
import { value as sending } from "../tx/options.ts";
import type * as Tx from "../tx/Tx.ts";
import { wait as waitFor } from "../tx/wait.ts";
import { bridgeERC20To, TOKEN_GAS, TRANSFER_GAS } from "./bridge.ts";
import { DepositMissing, DepositUndelivered } from "./deposit/errors.ts";
import { again, FailedRelayedMessage, type Retry, successfulMessages } from "./messenger.ts";
import * as Portal from "./OptimismPortal.ts";
import { L2_MESSENGER } from "./predeploys.ts";

export { DepositMissing as Missing, DepositUndelivered as Undelivered };
export type { Retry };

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

/** What a hash is made of, so that no two kinds of deposit share one. Zero is a user's. */
const USER_DEPOSIT = new Uint8Array(32);

/** The byte a deposit transaction starts with. */
const DEPOSIT_TYPE = Uint8Array.of(0x7e);

const none = Uint8Array.of();

/** 32 bytes that hold an integer, as Solidity packs one. */
const word = (value: number): Uint8Array => Bytes.fromDigits(value.toString(16).padStart(64, "0"));

/**
 * The hash of the L2 transaction a deposit becomes. The L2 derives the transaction from the log
 * and from nothing else, so its hash is known before the L2 has it. `opaqueData` packs the
 * ether that came in (32 bytes), the ether sent on (32), the gas (8), whether it creates a
 * contract (1), then the data.
 */
const hashOf = ({
  from,
  to,
  opaqueData,
  log,
}: InstanceType<typeof Portal.TransactionDeposited>) => {
  const packed = Bytes.fromDigits(opaqueData, 2);
  const integer = (start: number, end: number) => {
    const first = packed.subarray(start, end).findIndex((byte) => byte !== 0);
    return first === -1 ? none : packed.subarray(start + first, end);
  };
  const place = Hash.keccak256(
    Bytes.concat([Bytes.fromDigits(log.blockHash, 2), word(log.logIndex)]),
  );
  const source = Hash.keccak256(Bytes.concat([USER_DEPOSIT, Bytes.fromDigits(place, 2)]));
  const isCreation = packed[72] === 1;
  return Hash.keccak256(
    Rlp.encode(
      [
        Bytes.fromDigits(source, 2),
        Bytes.fromDigits(from, 2),
        isCreation ? none : Bytes.fromDigits(to, 2),
        integer(0, 32),
        integer(32, 64),
        integer(64, 72),
        // not a transaction of the system
        none,
        packed.subarray(73),
      ],
      DEPOSIT_TYPE,
    ),
  );
};

/**
 * The transactions of `chain` that a receipt of the L1 creates, those of ERC-20 tokens included.
 * They are the `Tx.Transactions` of the L2: `Deposit.wait` waits for them, and `Tx.toJson`
 * stores them. A receipt with no deposit to `chain` gives no hash, and the wait for none fails:
 * a deposit sent on another chain than the L1 looks like this.
 *
 * ```text
 * service   none
 * RPC       none: the hashes are computed from the logs
 * ```
 */
export const of = (chain: Chain.OpStack, receipt: Receipt.Receipt): Tx.Transactions => {
  const deposits = Ev.decode(
    Portal.TransactionDeposited,
    receipt.logs.filter(({ address }) => address === chain.opStack.portal),
  ).filter(({ version }) => version === 0n);
  return {
    _tag: "Transactions",
    hashes: deposits.map(hashOf),
    // on the L2 a deposit of a contract comes from another address than the contract's
    from: deposits[0]?.from ?? receipt.from,
    chainId: chain.id,
  };
};

/** The messages that failed in a transaction of the L2. */
const failedIn = ({ logs }: Receipt.Receipt) =>
  Ev.decode(
    FailedRelayedMessage,
    logs.filter(({ address }) => address === L2_MESSENGER),
  );

/** Whether a message was run again since it failed, and succeeded. */
const wentThrough = (messageHash: Hash.Hash) =>
  Fn.encode(successfulMessages(messageHash)).pipe(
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
 * It is `Tx.wait` without `Tx.Dropped`. A deposit is in a block of the L1: the L2 has to include
 * it, however long its node says nothing of the hash. That holds as long as the block does. If
 * the L1 replaces it, the hash is another one and this waits for ever: ask for 5 confirmations
 * of the deposit first. The L2 takes the blocks of the L1 later than that, so no time is lost.
 *
 * It fails when the deposit did not do what it was for:
 *
 * - `Tx.Reverted`: the call reverted on the L2. Its ether is there, at the address that sent it.
 * - `Deposit.Undelivered`: a token was not given on the L2. The bridge of the L1 holds it, and
 *   {@link retry} asks for it again. Once that worked, the same wait succeeds.
 * - `Deposit.Missing`: there is nothing to wait for, as after a deposit sent on the wrong chain.
 *
 * `Tx.isOutcome` is true for the three. Any other failure means that the node did not answer: wait
 * again.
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
  | Transport.UnknownChain
  | Transport.Error,
  Transport.Transport
> =>
  deposits.hashes.length === 0
    ? Effect.fail(new DepositMissing({ chainId: deposits.chainId }))
    : waitFor(deposits, options).pipe(
        Effect.tap(delivered),
        Effect.catchTag("TxDropped", () => Effect.suspend(() => wait(deposits, options))),
      );

/**
 * The call that runs again the message of a deposit that failed on the L2, for the L2: the
 * transaction that failed is read there, and its message is given to the messenger as it was.
 * Anyone can send it, and what it gives goes to who the deposit was for.
 *
 * It is sent with its `fields`: `Tx.send(call, { fields })`. The gas has to be said, and is twice
 * what the deposit bought. With too little, the messenger succeeds and the message fails again,
 * so that no estimate finds it. {@link wait} says whether it worked.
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
  if (!found?.to || !found.input || !found.gas) {
    return yield* new TransportError({
      reason: { _tag: "MalformedResponse", body: null },
      message: `The node has no transaction ${hash}, in which the message ${messageHash} failed: ask a node of the L2 the deposit went to`,
    });
  }
  return again(found.to, found.input, found.gas);
});
