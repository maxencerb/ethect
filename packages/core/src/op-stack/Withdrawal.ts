/**
 * Withdrawals: ether, ERC-20 tokens and calls, from an OP Stack chain to the one it settles on.
 * One takes days and three transactions: started on the L2, proved on the L1, and finalised
 * there. A {@link Withdrawal} is plain data, all that the steps after the first need.
 *
 * ```text
 * on the L2   ether, erc20      the call that starts one
 *             of                what a receipt started: data to keep
 * on the L1   status, watch     where it stands
 * on the L2   prove             the call that proves it, for the L1
 * on no chain finalize          the call that finalises it, for the L1
 * ```
 *
 * Each step says the chain it is asked on, `Transport.on(base)`, and fails on another one.
 */
import { type DateTime, Duration, Effect, Equal, type Option, type Schema, Stream } from "effect";
import { address, bytes } from "../abi/types/hex.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { indexed } from "../abi/types/indexed.ts";
import { uint256 } from "../abi/types/integers.ts";
import type * as Call from "../call/Call.ts";
import type * as Chain from "../chain/Chain.ts";
import * as Ev from "../contract/Ev.ts";
import * as Fn from "../contract/Fn.ts";
import type { _ } from "../internal/names.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../transport/Transport.ts";
import { value as sending } from "../tx/options.ts";
import { withdrawTo } from "./bridge.ts";
import {
  type FinalizeError,
  finalizeWithdrawalTransactionExternalProof,
  type ProveError,
} from "./OptimismPortal.ts";
import { L2_STANDARD_BRIDGE, MESSAGE_PASSER } from "./predeploys.ts";
import { pointAt } from "./withdrawal/blocks.ts";
import { WithdrawalNoGame, WithdrawalUnsupported } from "./withdrawal/errors.ts";
import { schema as stored, text } from "./withdrawal/json.ts";
import { prove as proveWith } from "./withdrawal/prove.ts";
import { status as statusOf } from "./withdrawal/status.ts";

export { WithdrawalNoGame as NoGame, WithdrawalUnsupported as Unsupported };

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
  /** The output root it claims for the chain of the withdrawal. Nothing says yet that it is true. */
  readonly root: Hash.Hash;
  /** What the claim is about: a block of the L2, or its last block at a time in Unix seconds. */
  readonly at:
    | { readonly _tag: "Block"; readonly number: bigint }
    | { readonly _tag: "Timestamp"; readonly timestamp: bigint };
  /**
   * When a withdrawal proved now with this game could be finalised, if nobody disputes the game.
   * Absent when the game does not say when it ends.
   */
  readonly finalizableAt?: DateTime.Utc;
}

/** A proof on the L1. Anyone can prove a withdrawal, and each account has its own proof. */
export interface Proof {
  readonly submitter: Address.Address;
  readonly game: Address.Address;
  readonly provenAt: DateTime.Utc;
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
  /** No dispute game covers it yet: the L1 has not heard of its block. */
  interface WaitingToProve {
    readonly _tag: "WaitingToProve";
    /** When one should, from the pace of the last ones. Absent when they do not say. */
    readonly until?: DateTime.Utc;
  }
  /** It can be proved, with any of these games. The one that lets it end first is in front. */
  interface ReadyToProve {
    readonly _tag: "ReadyToProve";
    readonly games: readonly [Game, ...Array<Game>];
  }
  /** It was proved, and the claim it was proved with can still be disputed, or was settled a moment ago. */
  interface ChallengePeriod {
    readonly _tag: "ChallengePeriod";
    readonly proof: Proof;
    /**
     * When it can be finalised. Absent when nothing says when the game ends, as during a dispute.
     */
    readonly until?: DateTime.Utc;
    /** Whether the game is settled. Until it is, `until` holds if nobody disputes the game. */
    readonly resolved: boolean;
  }
  /** It can be finalised, with this proof. */
  interface ReadyToFinalize {
    readonly _tag: "ReadyToFinalize";
    readonly proof: Proof;
  }
  /** The portal is paused: nothing is proved nor finalised until it is not. */
  interface Paused {
    readonly _tag: "Paused";
  }
  /** Done, whether or not the call to its target succeeded. */
  interface Finalized {
    readonly _tag: "Finalized";
  }
}

/** What the interfaces of the bridges buy on the L1 for ether: enough for a transfer. */
const TRANSFER_GAS = 100_000n;

/** What they buy for a token. */
const TOKEN_GAS = 200_000n;

const initiateWithdrawal = Fn.payable<[target: _, gasLimit: _, data: _]>()("initiateWithdrawal", {
  inputs: [address, uint256, bytes],
});

const MessagePassed = Ev.make("MessagePassed", {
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

/**
 * The withdrawals that logs of the L2 started: those of a receipt, or of `eth_getLogs`.
 *
 * ```text
 * service   Transport, of the L2
 * RPC       eth_getBlockByNumber for the time of a block, when the node leaves it out of its logs
 * ```
 */
export const of: (
  chain: Chain.OpStack,
  from: { readonly logs: Receipt.Receipt["logs"] },
) => Effect.Effect<ReadonlyArray<Withdrawal>, Transport.Error, Transport.Transport> =
  Effect.fnUntraced(function* (chain, { logs }) {
    const started = Ev.decode(
      MessagePassed,
      logs.filter(({ address }) => address === MESSAGE_PASSER),
    );
    return yield* Effect.forEach(started, ({ log, withdrawalHash, ...message }) =>
      Effect.map(
        log.blockTimestamp === undefined
          ? Effect.map(pointAt(log.blockNumber), ({ timestamp }) => timestamp)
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
  });

/**
 * Where a withdrawal stands, as the contracts of the L1 say.
 *
 * The last ten proofs made for it are looked at, whoever made them. When there is none that
 * holds, the dispute games it can be proved with are.
 *
 * ```text
 * service   Call.Reader, Transport, of the L1
 * RPC       eth_call, several reads in each: from one, when it is finalised, to about nine
 * ```
 */
export const status: (
  withdrawal: Withdrawal,
) => Effect.Effect<
  Status,
  WithdrawalUnsupported | Transport.UnknownChain | Call.Error,
  Call.Reader | Transport.Transport
> = statusOf;

/**
 * The status of a withdrawal, asked again and again: the first one, then each that differs from
 * the one before. It ends after `Finalized`.
 *
 * ```text
 * service   Call.Reader, Transport, of the L1
 * RPC       those of `status`, at each interval
 * ```
 */
export const watch = (
  withdrawal: Withdrawal,
  {
    interval = Duration.minutes(1),
  }: { /** Default one minute. */ readonly interval?: Duration.Input } = {},
): Stream.Stream<
  Status,
  WithdrawalUnsupported | Transport.UnknownChain | Call.Error,
  Call.Reader | Transport.Transport
> =>
  Stream.tick(interval).pipe(
    Stream.mapEffect(() => statusOf(withdrawal)),
    Stream.changesWith((before: Status, now) => Equal.equals(before, now)),
    Stream.takeUntil(({ _tag }) => _tag === "Finalized"),
  );

/**
 * The call that proves a withdrawal, for the L1, built from the state of the L2. It takes the
 * first of the games that claims what the node of the L2 has: a game can claim anything until
 * it is disputed, and a withdrawal proved with a false claim has to be proved again.
 *
 * A node keeps the state of the past for some time only. When it has the one of no game, this
 * fails with what the node answered.
 *
 * ```text
 * service   Transport, of the L2
 * RPC       eth_getBlockByNumber and eth_getProof for each game tried. For a game about a time,
 *           a few eth_getBlockByNumber first
 * ```
 */
export const prove: (
  withdrawal: Withdrawal,
  games: readonly [Game, ...Array<Game>],
) => Effect.Effect<
  Call.Write<void, ProveError>,
  WithdrawalNoGame | Transport.UnknownChain | Transport.Error,
  Transport.Transport
> = proveWith;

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

/** The type of {@link schema}, under a name: the types built on it stay short. */
export interface schema extends Schema.Codec<Withdrawal, schema.Encoded> {}
export declare namespace schema {
  /** A {@link Withdrawal} as JSON data: each `bigint` a hex quantity, each address in EIP-55. */
  type Encoded = {
    readonly [Key in keyof Withdrawal]: Withdrawal[Key] extends number ? number : string;
  };
}

/** A withdrawal, decoded from JSON data: for a row of a database, or a field of data of your own. */
export const schema: schema = stored;

/** A withdrawal as text. It cannot fail. */
export const toJson = (withdrawal: Withdrawal): string => text.toJson(withdrawal);

/** The withdrawal a text holds. It never fails: nothing stored, and what is no withdrawal, are none. */
export const fromJson = (stored: string | null | undefined): Option.Option<Withdrawal> =>
  text.fromJson(stored);
