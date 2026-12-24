/**
 * A storage proof, as the portal reads one. Both walk the same trie, from its root to the slot,
 * but they do not cut it the same way: a node shorter than 32 bytes is written inside of its
 * parent, which `eth_getProof` gives once, and the portal wants each node as an entry of its own.
 */
import { Result } from "effect";
import * as Bytes from "../../crypto/bytes.ts";
import * as Rlp from "../../crypto/Rlp.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";

/** A branch: one child for each next digit of the path, and a value. */
const BRANCH = 17;

/**
 * The digits of the path a leaf holds. The first one says whether it is a leaf, and whether they
 * are odd in number: when they are not, a zero fills the byte.
 */
const pathOf = (packed: Uint8Array): string => {
  const digits = Hex.fromBytes(packed).slice(2);
  return digits.slice(Number.parseInt(digits[0]!, 16) % 2 === 1 ? 1 : 2);
};

/** The proof of a slot, with the leaf that its last branch holds inside of it as an entry too. */
export const unfolded = (slot: Hex.Hex, proof: ReadonlyArray<Hex.Hex>): ReadonlyArray<Hex.Hex> => {
  const last = proof.at(-1);
  if (last === undefined) return proof;
  const node = Result.getOrUndefined(Rlp.decode(Bytes.fromDigits(last, 2)));
  if (node === undefined || node instanceof Uint8Array || node.length !== BRANCH) return proof;
  const path = Hash.keccak256(Bytes.fromDigits(slot, 2));
  const leaf = node.find((child, digit) => {
    if (child instanceof Uint8Array || !(child[0] instanceof Uint8Array)) return false;
    return path.endsWith(digit.toString(16) + pathOf(child[0]));
  });
  return leaf === undefined ? proof : [...proof, Hex.fromBytes(Rlp.encode(leaf))];
};
