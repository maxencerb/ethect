/**
 * Frame transactions: type `0x06` (EIP-8141, experimental, as it was at commit `3c628d52` on
 * 2026-12-22). One transaction runs several calls, each with its own limits, and the account
 * that sends it is asked by a frame whether it accepts.
 *
 * ```text
 * prepare   the nonce, the fees and the limits      Transport
 * sign      the proofs of its hash                  the provers of the transaction
 * submit    to the network, and its hash            Transport
 * ```
 *
 * `check`, `hash`, `serialize`, `parse` and `maxGas` are arithmetic. `get` and `receipt` read one
 * from a node. `FrameSigner` does all of it behind `Tx.send`.
 *
 * What this module exports can change in any release.
 */
import { Effect, type Option, Result } from "effect";
import type * as Address from "../primitives/Address.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as CoreReceipt from "../rpc/shapes/chain/Receipt.ts";
import type { SignerError, SignerRejected } from "../signer/errors.ts";
import { deliver } from "../signer/local/deliver.ts";
import { onChain } from "../signer/onChain.ts";
import type * as Transport from "../transport/service.ts";
import * as Declared from "../tx/declared.ts";
import type { TxReverted, TxUnsupported } from "../tx/errors.ts";
import type { Draft, Frame, Gas } from "./Frame.ts";
import { FrameTxInvalid } from "./frames/errors.ts";
import { most } from "./frames/gas.ts";
import { hashes } from "./frames/hash.ts";
import * as Known from "./frames/known.ts";
import { prepared } from "./frames/prepare.ts";
import { decode as read } from "./frames/read.ts";
import { check as checked } from "./frames/rules.ts";
import { signed } from "./frames/sign.ts";
import { encode as written } from "./frames/wire.ts";
import type { Prover } from "./Prover.ts";

export { FrameTxInvalid as Invalid } from "./frames/errors.ts";
export { spec } from "./frames/protocol.ts";

/** What a transaction says, before and after it is signed. */
export interface Fields {
  readonly chainId: number;
  /** The one of its account, or of its keys in a later text: up to 64 bits. */
  readonly nonce: bigint;
  /** The keys of its nonce, in a later text. A node may give some, and none is sent. */
  readonly nonceKeys?: ReadonlyArray<bigint> | undefined;
  /** The account that sends it. */
  readonly sender: Address.Address;
  /** Every frame but the proofs, which always come first. */
  readonly frames: ReadonlyArray<Frame>;
  /** The most the transaction may cost, in wei: gas of both kinds, and blobs. */
  readonly maxFee: bigint;
  readonly maxPriorityFeePerGas: bigint;
  readonly blobVersionedHashes?: ReadonlyArray<Hash.Hash> | undefined;
}

/** A transaction to sign: who proves is part of what is signed. */
export interface Unsigned extends Fields {
  readonly proofs: ReadonlyArray<Prover>;
}

/** A proof as a transaction carries it. */
export interface Proof {
  /** The contract that checks it. Absent: the account that sends. */
  readonly verifier?: Address.Address | undefined;
  readonly key: Hex.Hex;
  /** What the key signed: 32 or 40 bytes of the hash of this transaction, or bytes of its own. */
  readonly message: 32 | 40 | Hex.Hex;
  readonly proof: Hex.Hex;
  /** What the verifier may use. Paid whole. */
  readonly gas: bigint;
}

/** A transaction with its proofs: what a node takes. */
export interface Signed extends Fields {
  readonly proofs: ReadonlyArray<Proof>;
}

/** What became of a frame. */
export interface Outcome {
  /**
   * - `"succeeded"`: what it did stands
   * - `"failed"`: it reverted, or ran out of one of its two budgets
   * - `"rolledBack"`: it succeeded, and what it did went with another frame of its batch
   * - `"skipped"`: it did not run, for the same reason
   * - its number, `"0x3"`: an outcome of a later text
   */
  readonly outcome: "succeeded" | "rolledBack" | "failed" | "skipped" | Hex.Hex;
  readonly gasUsed: Gas;
  readonly logs: CoreReceipt.Receipt["logs"];
}

/** A receipt, with who paid and what became of each frame. */
export interface Receipt extends CoreReceipt.Receipt {
  readonly payer: Address.Address;
  readonly proofs: ReadonlyArray<Outcome>;
  /** One per frame, at the place it has in the `frames` of the transaction. */
  readonly frames: ReadonlyArray<Outcome>;
}

/**
 * The transaction, with what was left out: the nonce, the fees, and the limits of each frame
 * that has none. Frames that cannot go together fail before anything is asked.
 *
 * ```text
 * service  Transport
 * nonce    eth_getTransactionCount(sender, "pending")
 * fees     the base fee of the latest block, eth_maxPriorityFeePerGas:
 *          maxFee is the most gas it can use, at twice the base fee and the tip
 * limits   eth_simulateV1, when one is missing: every call runs after the ones before it
 * ```
 *
 * A frame that would revert fails with `Tx.Reverted`, whose `call` is its place in `frames`. To
 * send it all the same, set its `gas`.
 */
export const prepare = (transaction: {
  readonly sender: Address.Address;
  readonly proofs: ReadonlyArray<Prover>;
  readonly frames: ReadonlyArray<Draft>;
  readonly nonce?: bigint;
  readonly maxFee?: bigint;
  readonly maxPriorityFeePerGas?: bigint;
}): Effect.Effect<
  Unsigned,
  FrameTxInvalid | TxReverted<never> | TxUnsupported | Transport.Error,
  Transport.Transport
> =>
  Effect.catchTag(prepared(transaction), "EstimateReverted", ({ call, data, cause }) =>
    // the frames are bytes: which errors their contracts declare is not known here
    Effect.fail(
      Declared.reverted(
        { call, data, ...(cause && { cause }) },
        { errors: [] },
        [],
      ) as TxReverted<never>,
    ),
  );

/** Asks each prover for its proof of the hash, in turn. Nothing is sent. */
export const sign: (
  transaction: Unsigned,
) => Effect.Effect<Signed, FrameTxInvalid | SignerRejected | SignerError> = signed;

/**
 * Hands the transaction to the network, and gives its hash: `Tx.wait(hash)` waits for it. With
 * no answer, the same bytes go again, for two minutes. Said to be on another chain than the
 * transport, it fails with `Signer.Error` `"ChainMismatch"`.
 *
 * ```text
 * service  Transport
 * RPC      eth_sendRawTransaction
 * ```
 *
 * An account has one frame transaction waiting at a time: a node refuses a second one until the
 * first is in a block.
 */
export const submit = (
  transaction: Signed,
): Effect.Effect<Hash.Hash, FrameTxInvalid | SignerError | Transport.Error, Transport.Transport> =>
  Effect.fromResult(
    Result.all({ raw: serializeResult(transaction), hash: hashResult(transaction) }),
  ).pipe(
    Effect.tap(() => onChain(transaction.chainId)),
    Effect.flatMap(deliver),
    // in doubt too: a wait says what became of it
    Effect.map((delivered) => delivered.hash),
  );

/** {@link check} as a `Result`, for code that is not inside an `Effect`. */
export const checkResult = <T extends Unsigned | Signed>(
  transaction: T,
): Result.Result<T, FrameTxInvalid> => checked(transaction);

/** The transaction, when the rules of the text hold: those that need no node. */
export const check = <T extends Unsigned | Signed>(
  transaction: T,
): Effect.Effect<T, FrameTxInvalid> => Effect.fromResult(checked(transaction));

/** {@link hash} as a `Result`. */
export const hashResult = (
  transaction: Unsigned | Signed,
): Result.Result<Hash.Hash, FrameTxInvalid> => Result.map(hashes(transaction), (all) => all[32]);

/**
 * What is signed, and what a node knows the transaction by: SHAKE256 of its bytes without its
 * proofs. The same before it is signed and after.
 */
export const hash = (transaction: Unsigned | Signed): Effect.Effect<Hash.Hash, FrameTxInvalid> =>
  Effect.fromResult(hashResult(transaction));

/** {@link serialize} as a `Result`. */
export const serializeResult = (transaction: Signed): Result.Result<Hex.Hex, FrameTxInvalid> =>
  Result.map(Result.map(checked(transaction), written), Hex.fromBytes);

/** The bytes a node takes. */
export const serialize = (transaction: Signed): Effect.Effect<Hex.Hex, FrameTxInvalid> =>
  Effect.fromResult(serializeResult(transaction));

/** {@link parse} as a `Result`. */
export const parseResult = (raw: Hex.Hex): Result.Result<Signed, FrameTxInvalid> =>
  Result.flatMap(
    Result.mapError(Hex.toBytesResult(raw), ({ message }) => new FrameTxInvalid({ message })),
    read,
  );

/** Reads the bytes of a transaction. {@link serialize} gives the same bytes back. */
export const parse = (raw: Hex.Hex): Effect.Effect<Signed, FrameTxInvalid> =>
  Effect.fromResult(parseResult(raw));

/** The most gas it can use, of both kinds: `maxFee` covers it at the base fee of its block. */
export const maxGas = (transaction: Unsigned | Signed): bigint => {
  const { execution, state } = most(transaction);
  return execution + state;
};

/**
 * A frame transaction by its hash, pending or in a block: none when the node does not know it.
 * One of another type fails with `FrameTx.Invalid`. What a later text adds is given as its number,
 * where there is a place for it: {@link check} says whether it could be sent.
 *
 * ```text
 * service  Transport
 * RPC      eth_getTransactionByHash
 * ```
 */
export const get: (
  hash: Hash.Hash,
) => Effect.Effect<Option.Option<Signed>, FrameTxInvalid | Transport.Error, Transport.Transport> =
  Known.transaction;

/**
 * The receipt of a frame transaction, with what became of each frame: none when it is in no
 * block. One that failed is given too: `Tx.receipt` and `Tx.wait` fail for it.
 *
 * ```text
 * service  Transport
 * RPC      eth_getTransactionByHash, eth_getTransactionReceipt
 * ```
 */
export const receipt: (
  hash: Hash.Hash,
) => Effect.Effect<Option.Option<Receipt>, FrameTxInvalid | Transport.Error, Transport.Transport> =
  Known.receipt;
