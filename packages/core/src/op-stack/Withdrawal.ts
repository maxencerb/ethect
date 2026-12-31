/**
 * Withdrawals: ether, ERC-20 tokens and calls, from an OP Stack chain to the one it settles on.
 * One takes days and three transactions: started on the L2, proved on the L1, and finalised
 * there. A {@link Withdrawal} is plain data, all that the steps after the first need.
 *
 * ```text
 * on the L2   ether, erc20      the call that starts one
 *             of                what a receipt started: data to keep
 * on the L1   status, changes   where it stands
 * on the L2   prove             the call that proves it, for the L1
 * on no chain finalize          the call that finalises it, for the L1
 *             retry             the call that asks again for a token that did not come out
 * ```
 *
 * Each step says the chain it is asked on, `Transport.on(base)`. `of`, `status`, `changes` and
 * `prove` fail on another one. The calls that `ether`, `erc20`, `prove` and `finalize` give do not
 * know where they are sent: ether withdrawn on the L1 by mistake is sent, and lost.
 */
import { type DateTime, Duration, Effect, Equal, Option, type Schema, Stream } from "effect";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address, bytes } from "../abi/types/hex.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256 } from "../abi/types/integers.ts";
import type * as Call from "../call/Call.ts";
import type * as Chain from "../chain/Chain.ts";
import { byNumber } from "../chain/heads.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import { TransportError } from "../errors/TransportError.ts";
import type { _ } from "../internal/names.ts";
import { noBlock } from "../internal/noBlock.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../transport/Transport.ts";
import { onChain } from "../internal/onChain.ts";
import { value as sending } from "../tx/options.ts";
import { besideSend } from "../tx/unsent.ts";
import { TOKEN_GAS, TRANSFER_GAS, withdrawTo } from "./bridge.ts";
import {
  type FinalizeError,
  finalizeWithdrawalTransactionExternalProof,
  type ProveError,
} from "./OptimismPortal.ts";
import { logsOf } from "./logs.ts";
import { again, type Retry } from "./messenger.ts";
import type { Moved } from "./moved.ts";
import { L2_STANDARD_BRIDGE, MESSAGE_PASSER } from "./predeploys.ts";
import { delays as delaysOf } from "./withdrawal/delays.ts";
import { describe as described } from "./withdrawal/describe.ts";
import { WithdrawalNoGame, WithdrawalUndone, WithdrawalUnsupported } from "./withdrawal/errors.ts";
import { isItsHash } from "./withdrawal/hashed.ts";
import { schema as stored, text } from "./withdrawal/json.ts";
import { ProofInvalid } from "../rpc/shapes/chain/proof/errors.ts";
import { prove as proveWith } from "./withdrawal/prove.ts";
import { status as statusOf } from "./withdrawal/status.ts";

export {
  // `Proof.Invalid` of `@ethect/core/rpc`, for who only has this import
  ProofInvalid,
  WithdrawalNoGame as NoGame,
  WithdrawalUndone as Undone,
  WithdrawalUnsupported as Unsupported,
};
export type { Moved, Retry };

/** A withdrawal that was started. */
export interface Withdrawal {
  /** The chain it leaves. */
  readonly chainId: number;
  /** The chain it goes to. */
  readonly sourceId: number;
  /** The portal it comes out of, on the chain it goes to. */
  readonly portal: Address.Address;
  /** The transaction that started it. */
  readonly transactionHash: Hash.Hash;
  /** The block it was started in. */
  readonly blockNumber: bigint;
  /** The time of that block, in Unix seconds. */
  readonly timestamp: bigint;
  /** Its number among the withdrawals of the chain, with a version in the first bytes. */
  readonly nonce: bigint;
  /** Who started it: the messenger of the L2 for a token. */
  readonly sender: Address.Address;
  /** What is called at the end, on the L1: the messenger there for a token. */
  readonly target: Address.Address;
  readonly value: bigint;
  readonly gasLimit: bigint;
  readonly data: Hex.Hex;
  /** What both chains know it by. It is the hash of no transaction. */
  readonly hash: Hash.Hash;
}

/** A dispute game a withdrawal can be proved with: a claim of the state of the L2. */
export interface Game {
  /** Its index in the list of the factory. */
  readonly index: bigint;
  readonly address: Address.Address;
  /** Its kind. Open: a chain may move to another one. */
  readonly type: number;
  /**
   * The output root it claims for the chain of the withdrawal. Nothing says yet that it is true.
   */
  readonly root: Hash.Hash;
  /** What the claim is about: a block of the L2, or its last block at a time in Unix seconds. */
  readonly at:
    | { readonly _tag: "Block"; readonly number: bigint }
    | { readonly _tag: "Timestamp"; readonly timestamp: bigint };
  /**
   * When a withdrawal proved now with this game could be finalised, if nobody disputes the game:
   * not before. Absent when the game does not say when it ends, as during a dispute.
   */
  readonly finalizableAt?: DateTime.Utc;
}

/** A proof on the L1. Anyone can prove a withdrawal, and each account has its own proof. */
export interface Proof {
  /** Whose it is. When it is a stranger's, they can start its wait again by proving again. */
  readonly submitter: Address.Address;
  readonly game: Address.Address;
  readonly provenAt: DateTime.Utc;
}

/** A message that came out on the L1 and failed there: a token or ether that was not given. */
export interface Undelivered {
  /** What the messenger of the L1 knows the message by. It is the hash of no transaction. */
  readonly messageHash: Hash.Hash;
  /** The messenger of the L1, which keeps it. */
  readonly messenger: Address.Address;
  /** The call that runs it. */
  readonly data: Hex.Hex;
  /** The least gas it had. */
  readonly gas: bigint;
}

/** How long the withdrawals of a chain take. */
export interface Delays {
  /**
   * How long after its proof a withdrawal can be finalised, at most, when nobody disputes the claim
   * and somebody settles it at its end. Absent when the last games do not say when they end.
   */
  readonly afterProof?: Duration.Duration;
}

/** Where a withdrawal stands. */
export type Status =
  | Status.WaitingToProve
  | Status.ReadyToProve
  | Status.ChallengePeriod
  | Status.ReadyToFinalize
  | Status.Paused
  | Status.Finalized;

export declare namespace Status {
  /** What every status has. */
  interface Read {
    /**
     * The time of the block of the L1 it was read in. The moments of a status are on that clock:
     * `until` is this long after `readAt`, whatever the clock of the device says.
     */
    readonly readAt: DateTime.Utc;
  }
  /**
   * There is no dispute game to prove it with yet: the L1 has most often not heard of its block.
   */
  interface WaitingToProve extends Read {
    readonly _tag: "WaitingToProve";
    /** When there should be one, from the pace of the last ones. Absent when they do not say. */
    readonly until?: DateTime.Utc;
    /** As for `ReadyToProve`. */
    readonly refused?: Proof;
  }
  /** It can be proved, with any of these games. The one that lets it end first is in front. */
  interface ReadyToProve extends Read {
    readonly _tag: "ReadyToProve";
    readonly games: readonly [Game, ...Array<Game>];
    /**
     * The proof that was made for it and fell with its game: it has to be proved again. The latest
     * one, or the one of the `submitter` that was named. Absent when nobody proved it yet, and
     * when the proof was deleted since, which anyone can do once its game was lost.
     */
    readonly refused?: Proof;
  }
  /**
   * It was proved, and the claim it was proved with can still be disputed, or was settled a moment
   * ago.
   */
  interface ChallengePeriod extends Read {
    readonly _tag: "ChallengePeriod";
    readonly proof: Proof;
    /**
     * Not before this moment, if nobody disputes the game: a game can end later than it could,
     * and one of Base ends after the game it builds on. Absent when nothing says when the game
     * ends, as during a dispute.
     */
    readonly until?: DateTime.Utc;
    /** Whether the game is settled. Until it is, `until` holds if nobody disputes the game. */
    readonly resolved: boolean;
  }
  /** It can be finalised, with this proof. */
  interface ReadyToFinalize extends Read {
    readonly _tag: "ReadyToFinalize";
    readonly proof: Proof;
  }
  /** The portal is paused: nothing is proved nor finalised until it is not. */
  interface Paused extends Read {
    readonly _tag: "Paused";
  }
  /** Over: the portal made the call to its target, once. */
  interface Finalized extends Read {
    readonly _tag: "Finalized";
    /**
     * There when the call failed, and can be made again: `Withdrawal.retry`. All that goes through
     * the messenger is a message, which it keeps when it fails: a token, and ether sent over the
     * bridge. Absent once a retry worked.
     *
     * Its absence says nothing of what the messenger does not keep: a withdrawal that is no
     * message, as one of `Withdrawal.ether`, and a message to the portal or to the messenger
     * itself, which it refuses. Only the event `WithdrawalFinalized` tells that their call failed,
     * and nothing makes it again.
     */
    readonly undelivered?: Undelivered;
  }
}

const initiateWithdrawal = Fn.payable<[target: _, gasLimit: _, data: _]>()("initiateWithdrawal", {
  inputs: [address, uint256, bytes],
});

/**
 * The event of the L2 for each withdrawal that is started. `Ev.logs` finds with it those whose hash
 * was lost, and {@link of} reads them. `sender` is the account that sent ether. For a token, and
 * for ether over the bridge, it is the messenger of the L2, whoever started it: {@link describe}
 * says who.
 */
export const MessagePassed = Ev.make("MessagePassed", {
  nonce: indexed(uint256),
  sender: indexed(address),
  target: indexed(address),
  value: uint256,
  gasLimit: uint256,
  data: bytes,
  withdrawalHash: bytes32,
});

/**
 * The call that starts a withdrawal of ether, or of a call made on the L1. It is for the L2.
 *
 * ```text
 * service   none: `Tx.send` sends it, on the L2
 * RPC       none
 * ```
 */
export const ether = ({
  to,
  value,
  data = "0x",
  gas = TRANSFER_GAS,
}: {
  /** Who receives it on the L1. */
  readonly to: Address.Address;
  readonly value: bigint;
  /**
   * A call to make on `to`. It is made once: when it fails, the withdrawal is finalised all the
   * same, and its ether is lost.
   */
  readonly data?: Hex.Hex;
  /** The least gas the call has on the L1. Default 100,000. */
  readonly gas?: bigint;
}): Call.Write<void, never, "payable"> =>
  initiateWithdrawal(to, gas, data).at(MESSAGE_PASSER).pipe(sending(value));

/**
 * The call that starts a withdrawal of an ERC-20 token that was deposited. It is for the L2. The
 * bridge minted the token and burns it: it needs no allowance.
 *
 * ```text
 * service   none: `Tx.send` sends it, on the L2
 * RPC       none
 * ```
 */
export const erc20 = ({
  token,
  to,
  amount,
  gas = TOKEN_GAS,
}: {
  /** The token on the L2. It knows its token on the L1. */
  readonly token: Address.Address;
  /** Who receives it on the L1. */
  readonly to: Address.Address;
  readonly amount: bigint;
  /** The least gas the transfer has on the L1. Default 200,000. */
  readonly gas?: bigint;
}): Call.Write<void, never, "payable"> =>
  withdrawTo(token, to, amount, gas, "0x").at(L2_STANDARD_BRIDGE);

/** The time of a block, in Unix seconds. */
const timeOf = Effect.fnUntraced(function* (number: bigint) {
  const head = yield* byNumber(number);
  return head === undefined ? yield* Effect.fail(noBlock(number)) : head.timestamp;
});

/**
 * The withdrawals that logs of the L2 started: those of a receipt, or of `eth_getLogs`. The
 * transport is the one of `chain`: on another one it fails. It fails too when a node says one
 * under a hash that is not the one of its message.
 *
 * ```text
 * service   Transport, of the L2
 * RPC       eth_chainId once, when the transport is given for no chain. eth_getBlockByNumber
 *           for the time of a block, when the node leaves it out of its logs
 * ```
 */
export const of: (
  chain: Chain.OpStack,
  from: { readonly logs: Receipt.Receipt["logs"] },
) => Effect.Effect<
  ReadonlyArray<Withdrawal>,
  Transport.UnknownChain | Transport.Error,
  Transport.Transport
> = Effect.fnUntraced(function* (chain, { logs }) {
  yield* onChain(chain.id, "The withdrawal", "read it");
  const started = Ev.decode(MessagePassed, logsOf(logs, MESSAGE_PASSER));
  const withdrawals = yield* Effect.forEach(started, ({ log, withdrawalHash, ...message }) =>
    Effect.map(
      log.blockTimestamp === undefined
        ? timeOf(log.blockNumber)
        : Effect.succeed(log.blockTimestamp),
      (timestamp): Withdrawal => ({
        chainId: chain.id,
        sourceId: chain.sourceId,
        portal: chain.opStack.portal,
        transactionHash: log.transactionHash,
        blockNumber: log.blockNumber,
        timestamp,
        nonce: message.nonce,
        sender: message.sender,
        target: message.target,
        value: message.value,
        gasLimit: message.gasLimit,
        data: message.data,
        hash: withdrawalHash,
      }),
    ),
  );
  if (!withdrawals.every(isItsHash)) {
    return yield* new TransportError({
      reason: { _tag: "MalformedResponse", body: null },
      message:
        "The node says a withdrawal under a hash that is not the one of its message: ask another node of the L2",
    });
  }
  return withdrawals;
}, besideSend);

/**
 * How long the withdrawals of `chain` take, for a page that says it before one is started. It is
 * what the portal and its last five games say now. A dispute makes one longer, and once there is a
 * withdrawal {@link status} gives the moment itself.
 *
 * ```text
 * service   Call.Reader, Transport, of the L1
 * RPC       eth_call, several reads in each: 4
 * ```
 */
export const delays: (
  chain: Chain.OpStack,
) => Effect.Effect<
  Delays,
  WithdrawalUnsupported | Transport.UnknownChain | Call.Error,
  Call.Reader | Transport.Transport
> = delaysOf;

/**
 * What a withdrawal moves: ether, a token, or a message. A token is a call in the call of the
 * withdrawal, whose `sender`, `target` and `value` say nothing of it.
 *
 * Who sent it chose both addresses of a token: anyone can start one that names USDC and never gives
 * any. Compare both with the tokens you know before you show a name.
 *
 * ```text
 * service   none
 * RPC       none: it is read in the withdrawal
 * ```
 */
export const describe: (withdrawal: Withdrawal) => Moved = described;

/**
 * Where a withdrawal stands, as the contracts of the L1 say.
 *
 * Every proof made for it is looked at, whoever made it: the one that ends first counts. When
 * there is none that holds, the dispute games it can be proved with are looked at.
 *
 * A proof of a stranger saves a transaction, and they can start its wait again by proving again.
 * With `submitter`, only the proof of that account counts.
 *
 * It reads the L1 alone, which does not know what the L2 undid: a withdrawal the L2 took back in
 * a reorganization is still `ReadyToProve` here. `prove` reads the L2, and fails with `Undone`.
 *
 * ```text
 * service   Call.Reader, Transport, of the L1
 * RPC       eth_call, several reads in each: 1 when it is finalised, 2 for a token; 2 when it can be
 *           finalised, 3 while its proof waits; 4 before there is a claim, 5 to choose one, and up
 *           to 12 on Base once the withdrawal is some hours old. One more when several accounts
 *           proved it, one more when the claim of its proof fell, and two more when the last games
 *           of the chain are of a type the portal does not trust
 * ```
 */
export const status: (
  withdrawal: Withdrawal,
  options?: {
    /** The only account whose proof counts. The proofs of the others are then not read. */
    readonly submitter?: Address.Address;
  },
) => Effect.Effect<
  Status,
  WithdrawalUnsupported | Transport.UnknownChain | Call.Error,
  Call.Reader | Transport.Transport
> = (withdrawal, options) => besideSend(statusOf(withdrawal, options));

/** A status without what moves with the clock alone. */
const lasting = (status: Status) => ({
  ...status,
  readAt: undefined,
  ...(status._tag === "ReadyToProve" && {
    games: status.games.map((game) => ({ ...game, finalizableAt: undefined })),
  }),
});

/**
 * The status of a withdrawal, asked again and again: the first one, then each that differs from
 * the one before. It ends after `Finalized`. `readAt` and the `finalizableAt` of the games move
 * with the clock, and are no difference.
 *
 * ```text
 * service   Call.Reader, Transport, of the L1
 * RPC       those of `status`, at each interval
 * ```
 */
export const changes = (
  withdrawal: Withdrawal,
  {
    interval = Duration.minutes(1),
    ...options
  }: {
    /** Default one minute. */
    readonly interval?: Duration.Input;
    /** The only account whose proof counts, as for `status`. */
    readonly submitter?: Address.Address;
  } = {},
): Stream.Stream<
  Status,
  WithdrawalUnsupported | Transport.UnknownChain | Call.Error,
  Call.Reader | Transport.Transport
> =>
  Stream.tick(interval).pipe(
    Stream.mapEffect(() => status(withdrawal, options)),
    Stream.changesWith((before: Status, now) => Equal.equals(lasting(before), lasting(now))),
    Stream.takeUntil(({ _tag }) => _tag === "Finalized"),
  );

/**
 * The call that proves a withdrawal, for the L1, built from the state of the L2. It takes the
 * first of the games that claims what the node of the L2 has: a game can claim anything until
 * it is disputed, and a withdrawal proved with a false claim has to be proved again.
 *
 * A node keeps the state of the past for some time only. When it has the one of no game, this
 * fails with what the node answered. It fails with `Proof.Invalid` when a game claims the state
 * of the node, and the proof the node gave does not hold there: ask another node.
 *
 * It is also what finds a withdrawal the L2 undid, which Ethereum knows nothing of: a claim that
 * is true of a later block, without the withdrawal, is a failure of its own, `Undone`.
 *
 * ```text
 * service   Transport, of the L2
 * RPC       eth_getBlockByNumber and eth_getProof for each game tried. For a game about a time,
 *           a few eth_getBlockByNumber first. eth_getStorageAt once, when the state of a game
 *           that should have the withdrawal is without it
 * ```
 */
export const prove: (
  withdrawal: Withdrawal,
  games: readonly [Game, ...Array<Game>],
) => Effect.Effect<
  Call.Write<void, ProveError>,
  WithdrawalNoGame | WithdrawalUndone | ProofInvalid | Transport.UnknownChain | Transport.Error,
  Transport.Transport
> = (withdrawal, games) => besideSend(proveWith(withdrawal, games));

/**
 * The call that finalises a withdrawal, for the L1. Anyone can send it, with the proof of anyone:
 * what it gives goes to its target.
 *
 * ```text
 * service   none: `Tx.send` sends it, on the L1
 * RPC       none
 * ```
 */
export const finalize = (
  withdrawal: Withdrawal,
  { submitter }: Pick<Proof, "submitter">,
): Call.Write<void, FinalizeError> =>
  finalizeWithdrawalTransactionExternalProof(withdrawal, submitter).at(withdrawal.portal);

/**
 * The call that runs again the message of a withdrawal that failed on the L1, for the L1: what a
 * `Finalized` status holds as `undelivered`. Anyone can send it, and what it gives goes to who the
 * withdrawal was for: a token, or ether sent over the bridge.
 *
 * It is sent with its `fields`: `Tx.send(call, { fields })`. The gas has to be said, and is twice
 * what the withdrawal asked for, up to the most a transaction may have on Ethereum. With too
 * little, the messenger succeeds and the message fails again, so that no estimate finds it.
 * `status` says whether it worked.
 *
 * ```text
 * service   none: `Tx.send` sends it, on the L1
 * RPC       none
 * ```
 */
export const retry = ({ messenger, data, gas }: Undelivered): Retry => again(messenger, data, gas);

/** The type of {@link schema}, under a name: the types built on it stay short. */
export interface schema extends Schema.Codec<Withdrawal, schema.Encoded> {}
export declare namespace schema {
  /** A {@link Withdrawal} as JSON data: each `bigint` a hex quantity, each address in EIP-55. */
  type Encoded = {
    readonly [Key in keyof Withdrawal]: Withdrawal[Key] extends number ? number : string;
  };
}

/**
 * A withdrawal, decoded from JSON data: for a row of a database, or a field of data of your own.
 *
 * It knows no chain, so the `portal` is trusted: `prove`, `finalize` and `retry` send to what it
 * leads to. When somebody else wrote the data, first check that `withdrawal.portal` is
 * `base.opStack.portal`, as {@link fromJson} does.
 */
export const schema: schema = stored;

/** A withdrawal as text. It cannot fail. */
export const toJson = (withdrawal: Withdrawal): string => text.toJson(withdrawal);

/**
 * The withdrawal of `chain` that a text holds. Nothing stored, `null` or `undefined`, is none. A text
 * that holds no withdrawal is a failure, `Unsupported` for the reason `Unreadable`: one may be
 * waiting on the L1. The hash does not cover the portal, which the next steps are sent to: one that
 * is not the portal of `chain` is refused, for the reason `OtherPortal`.
 */
export const fromJson = (
  chain: Chain.OpStack,
  stored: string | null | undefined,
): Effect.Effect<Option.Option<Withdrawal>, WithdrawalUnsupported> => {
  if (stored === null || stored === undefined) return Effect.succeedNone;
  const refused = (reason: WithdrawalUnsupported["reason"]) =>
    Effect.fail(new WithdrawalUnsupported({ reason }));
  const expected = chain.opStack.portal;
  return Option.match(text.fromJson(stored), {
    onNone: () => refused({ _tag: "Unreadable" }),
    onSome: (withdrawal) =>
      withdrawal.portal === expected
        ? Effect.succeedSome(withdrawal)
        : refused({ _tag: "OtherPortal", portal: withdrawal.portal, expected }),
  });
};
