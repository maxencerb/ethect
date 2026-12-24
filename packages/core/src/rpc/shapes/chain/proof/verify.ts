/**
 * What `eth_getProof` answered, checked against a state root.
 *
 * ```text
 * stateRoot   ─ accountProof ─▸ the account: its nonce, balance, code hash and storage root
 * storage root ─ each proof ──▸ the value of a slot
 * ```
 *
 * The storage root is the one the first proof ends at, and never the one written in the answer.
 */
import { Effect, Result } from "effect";
import * as Bytes from "../../../../crypto/bytes.ts";
import * as Rlp from "../../../../crypto/Rlp.ts";
import * as Trie from "../../../../crypto/Trie.ts";
import type * as Hash from "../../../../primitives/Hash.ts";
import * as Hex from "../../../../primitives/Hex.ts";
import { quoted } from "../../../../internal/quoted.ts";
import type { Proof } from "../Proof.ts";
import { ProofInvalid } from "./errors.ts";

/** The hash of no code. */
const NO_CODE = "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470";
const ZERO = `0x${"0".repeat(64)}`;

/** What is known of an account: each field with the ways it can be written, the first being its own. */
interface Account {
  readonly nonce: readonly [bigint];
  readonly balance: readonly [bigint];
  readonly storageHash: readonly [Hash.Hash, ...Array<string>];
  readonly codeHash: readonly [string, ...Array<string>];
}

/** An account that is in no trie. Clients write the hashes of nothing, or zeros. */
const ABSENT: Account = {
  nonce: [0n],
  balance: [0n],
  storageHash: [Trie.EMPTY, ZERO],
  codeHash: [NO_CODE, ZERO],
};

/** The account a leaf holds. None when it is not one. */
const accountOf = (leaf: Uint8Array): Account | undefined => {
  const fields = Result.getOrUndefined(Rlp.decode(leaf));
  if (fields === undefined || fields instanceof Uint8Array || fields.length !== 4) return undefined;
  const [nonce, balance] = [Trie.integer(fields[0]), Trie.integer(fields[1])];
  const [storage, code] = [fields[2], fields[3]];
  if (nonce === undefined || balance === undefined) return undefined;
  if (!(storage instanceof Uint8Array) || storage.length !== 32) return undefined;
  if (!(code instanceof Uint8Array) || code.length !== 32) return undefined;
  return {
    nonce: [nonce],
    balance: [balance],
    storageHash: [Hex.fromBytes(storage)],
    codeHash: [Hex.fromBytes(code)],
  };
};

const FIELDS = ["balance", "nonce", "codeHash", "storageHash"] as const;

/** What to do when a node says something else than its own proof. */
const LIE = "Do not trust this answer, and ask another node";

/** What does not hold in a proof, if anything. */
const invalid = (proof: Proof, stateRoot: Hash.Hash): ProofInvalid | undefined => {
  const { address, accountProof, storageProof } = proof;
  const account = (why: string, then = LIE) =>
    new ProofInvalid({
      part: "account",
      message: `The proof of the account ${address} does not hold: ${why}. ${then}`,
    });

  const found = Trie.walk(stateRoot, Bytes.fromDigits(address, 2), accountProof);
  if (Result.isFailure(found)) {
    const { why, otherRoot } = found.failure;
    return otherRoot
      ? account(why, "Ask for the proof at the block that has this state root")
      : account(why);
  }
  const { value: leaf } = found.success;
  const held = leaf === undefined ? ABSENT : accountOf(leaf);
  if (held === undefined) return account("its leaf holds no account as Ethereum writes one");
  for (const field of FIELDS) {
    const written = proof[field];
    // Scroll writes no `codeHash`: there is nothing to compare
    if (written === undefined) continue;
    if (!held[field].some((value) => String(value) === String(written).toLowerCase())) {
      return account(
        `the node wrote the ${field} ${quoted(written)}, and it gives ${held[field][0]}`,
      );
    }
  }

  const [root] = held.storageHash;
  for (const { key, value, proof } of storageProof) {
    const storage = (why: string) =>
      new ProofInvalid({
        part: "storage",
        key,
        message: `The proof of the slot ${quoted(key)} of ${address} does not hold: ${why}. ${LIE}`,
      });
    if (key.length > 66) return storage("a slot has at most 32 bytes");
    const slot = Trie.slot(root, Bytes.fromDigits(key.slice(2).padStart(64, "0")), proof);
    if (Result.isFailure(slot)) return storage(slot.failure.why);
    const held = slot.success.value ?? 0n;
    if (held !== value)
      return storage(`the node wrote the value ${quoted(value)}, and it gives ${held}`);
  }
  return undefined;
};

/**
 * Checks what `Eth.getProof` answered against the state root of a block you trust, and gives it
 * back. An account or a slot that does not exist is checked too: there is a proof that it is
 * absent, and a zero without one is refused.
 *
 * It proves what the answer says of the account and of the slots it names. `Eth.getProof` makes
 * sure that they are those that were asked for. For a proof that comes from elsewhere, compare
 * its `address` and each `key` yourself.
 *
 * ```text
 * service   none
 * RPC       none
 * ```
 */
export const verify = (proof: Proof, stateRoot: Hash.Hash): Effect.Effect<Proof, ProofInvalid> =>
  Effect.suspend(() => {
    const failure = invalid(proof, stateRoot);
    return failure === undefined ? Effect.succeed(proof) : Effect.fail(failure);
  });
