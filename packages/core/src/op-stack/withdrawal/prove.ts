/**
 * The call that proves a withdrawal, built from the L2. A game claims a root, the hash of the
 * state of the L2 at a block. The node of the L2 is asked for that state: when its root is the
 * one claimed, the state holds the withdrawal, and the proof says where.
 *
 * ```text
 * for each game, until one is right
 *   the block it is about     the one it names, or the last one at its time     chain/search.ts
 *   the state there           eth_getBlockByNumber, eth_getProof of the slot of the withdrawal
 *     another root            the game claims a state that is not: the next one
 *     the node has it not     too old or too new for this node: the next one
 *     its proof does not hold the node lies, or is broken: the next one
 *     it is without it        the claim is true, and the L2 undid the withdrawal: the next one
 * none                        → WithdrawalUndone if a true claim is without it, and the latest
 *                               block too: eth_getStorageAt. Else ProofInvalid if a proof did not
 *                               hold, else the failure of the node if it had one, else
 *                               WithdrawalNoGame
 * ```
 */
import { Effect, Result } from "effect";
import type * as Call from "../../call/Call.ts";
import * as Bytes from "../../crypto/bytes.ts";
import * as Trie from "../../crypto/Trie.ts";
import { latest } from "../../chain/heads.ts";
import { lastUntil } from "../../chain/search.ts";
import { ask } from "../../internal/ask.ts";
import { noBlock } from "../../internal/noBlock.ts";
import { onChain } from "../../internal/onChain.ts";
import * as Hash from "../../primitives/Hash.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { getProof, getStorageAt } from "../../rpc/namespaces/eth/state.ts";
import { type ProofInvalid, slotInvalid } from "../../rpc/shapes/chain/proof/errors.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type { TransportUnknownChain } from "../../transport/unknownChain.ts";
import { type ProveError, proveWithdrawalTransaction } from "../OptimismPortal.ts";
import { MESSAGE_PASSER } from "../predeploys.ts";
import type { Game, Withdrawal } from "../Withdrawal.ts";
import { WithdrawalNoGame, WithdrawalUndone } from "./errors.ts";

/** 32 zero bytes: the version of an output root, and the place of the mapping of withdrawals. */
const ZERO: Hex.Hex = `0x${"00".repeat(32)}`;

/** The hash of 32-byte words, one after the other. */
const hashOf = (...words: ReadonlyArray<Hex.Hex>): Hash.Hash =>
  Hash.keccak256(Bytes.concat(words.map((word) => Bytes.fromDigits(word, 2))));

/**
 * The place the message passer keeps a withdrawal at: `mapping(bytes32 => bool)`, its first slot.
 */
const slotOf = ({ hash }: Withdrawal) => hashOf(hash, ZERO);

/**
 * The number of the last block of the L2 made at `time` or before it, for a withdrawal. None when
 * the withdrawal is in a later one, and while the latest block is not past that time: a later one
 * could still be the last.
 */
const lastBlockAt = Effect.fnUntraced(function* (time: bigint, withdrawal: Withdrawal) {
  const { blockNumber, timestamp: from } = withdrawal;
  if (time < from) return undefined;
  const head = yield* latest;
  if (head === undefined) return yield* Effect.fail(noBlock("latest"));
  if (head.timestamp <= time) return undefined;
  const start = { number: blockNumber, timestamp: from };
  const [{ number, timestamp }] = yield* lastUntil(time, start, head);
  return timestamp === undefined ? yield* Effect.fail(noBlock(number)) : number;
});

/**
 * The proof with one game. None when the node does not have the state the game claims, and the
 * block of that state when it is a later one than the withdrawal was in, and is without it.
 */
const attempt = Effect.fnUntraced(function* (withdrawal: Withdrawal, { at, index, root }: Game) {
  const { blockNumber, portal } = withdrawal;
  const number = at._tag === "Block" ? at.number : yield* lastBlockAt(at.timestamp, withdrawal);
  if (number === undefined) return undefined;
  const slot = slotOf(withdrawal);
  const { block, proof } = yield* Effect.all(
    {
      block: ask(getBlockByNumber(number, false)),
      proof: ask(getProof(MESSAGE_PASSER, [slot], number)),
    },
    { concurrency: "unbounded" },
  );
  if (block === null || block.hash === null) return undefined;
  const state = {
    version: ZERO,
    stateRoot: block.stateRoot,
    messagePasserStorageRoot: proof.storageHash,
    latestBlockhash: block.hash,
  };
  const claimed = hashOf(
    state.version,
    state.stateRoot,
    state.messagePasserStorageRoot,
    state.latestBlockhash,
  );
  const [stored] = proof.storageProof;
  if (claimed !== root || stored === undefined) return undefined;
  // what the proof holds is read, and not what the node wrote beside it. The portal reads the same
  // nodes, with those that are inside of another one as entries of their own: as they are given
  // here
  const found = Trie.slot(proof.storageHash, Bytes.fromDigits(slot, 2), stored.proof);
  if (Result.isFailure(found)) return yield* slotInvalid(MESSAGE_PASSER, slot, found.failure.why);
  if (found.success.value !== 1n) return number < blockNumber ? undefined : number;
  return proveWithdrawalTransaction(withdrawal, index, state, found.success.nodes).at(portal);
});

export const prove: (
  withdrawal: Withdrawal,
  games: readonly [Game, ...Array<Game>],
) => Effect.Effect<
  Call.Write<void, ProveError>,
  WithdrawalNoGame | WithdrawalUndone | ProofInvalid | TransportUnknownChain | Error,
  Transport
> = Effect.fnUntraced(function* (withdrawal, games) {
  yield* onChain(withdrawal.chainId, "The withdrawal", "build its proof");
  let failure: ProofInvalid | Error | undefined;
  let without: bigint | undefined;
  for (const game of games) {
    const tried = yield* Effect.result(attempt(withdrawal, game));
    if (Result.isSuccess(tried)) {
      if (typeof tried.success === "object") return tried.success;
      without ??= tried.success;
      // a proof that does not hold is said first: a newer game changes nothing to it
    } else if (failure?._tag !== "ProofInvalid") failure = tried.failure;
  }
  if (without !== undefined) {
    // a transaction that was taken back may be in a later block since: then a later game has it
    const now = yield* ask(getStorageAt(MESSAGE_PASSER, slotOf(withdrawal), "latest"));
    if (/^0x0*$/.test(now)) {
      return yield* new WithdrawalUndone({
        withdrawal: withdrawal.hash,
        transaction: withdrawal.transactionHash,
        without,
      });
    }
  }
  return yield* Effect.fail(
    failure ?? new WithdrawalNoGame({ withdrawal: withdrawal.hash, games }),
  );
});
