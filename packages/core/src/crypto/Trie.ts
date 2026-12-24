/**
 * Merkle Patricia tries: where Ethereum keeps the accounts of a state, and the storage of each
 * account. A proof of a key is the nodes on the way to it, and each node is known by its hash,
 * which the node before it holds:
 *
 * ```text
 * root ─ hash of ▸ branch ─ hash of ▸ extension ─ hash of ▸ branch ─ holds ▸ leaf
 *                  1 digit            some digits           1 digit         the other digits
 * ```
 *
 * So a trusted root makes each of them trusted in turn. A way that ends where the key would have
 * been, and is not, proves that the key is absent.
 */
import { Result } from "effect";
import type { Hash } from "../primitives/Hash.ts";
import { keccak256 } from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Bytes from "./bytes.ts";
import * as Rlp from "./Rlp.ts";

/** The root of a trie that holds nothing. */
export const EMPTY = "0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421" as Hash;

/** The digits of a path: those of the hash of a key. */
const DIGITS = 64;

/** The fields of a branch: a child for each next digit, and the value of a path that ends there. */
const BRANCH = 17;

/** What a proof says of a key. */
export interface Found<A> {
  /** Its value. None when the proof shows that the trie does not hold the key. */
  readonly value: A | undefined;
  /**
   * The nodes on the way, from the root. One that is shorter than 32 bytes is written inside of
   * the node before it: here it is an entry of its own, whether or not the proof has it as one.
   */
  readonly nodes: ReadonlyArray<Hex.Hex>;
}

/** Why a proof does not hold. */
export interface Broken {
  readonly why: string;
  /** Whether it starts at another root, as the proof of another block does. */
  readonly otherRoot: boolean;
}

/** A leaf or an extension, whose first field packs these digits and which of the two it is. */
const unpacked = (packed: Rlp.Item | undefined) => {
  if (!(packed instanceof Uint8Array)) return undefined;
  // 0 or 1 for an extension, 2 or 3 for a leaf. The digits are odd in number when it is
  const [, kind, digits] = /^0x(0(?=0)|1|2(?=0)|3)(.*)$/.exec(Hex.fromBytes(packed)) ?? [];
  if (kind === undefined || digits === undefined) return undefined;
  const mark = Number(kind);
  return { leaf: mark >= 2, digits: mark % 2 === 1 ? digits : digits.slice(1) };
};

/**
 * Follows a proof from `root` to the value of `key`. Everything on the way is checked: that each
 * node is the one named before it, that it has the shape a node has at that place, and that no
 * node is left over.
 */
export const walk = (
  root: Hash,
  key: Uint8Array,
  proof: ReadonlyArray<Hex.Hex>,
): Result.Result<Found<Uint8Array>, Broken> => {
  const path = keccak256(key).slice(2);
  const nodes: Array<Hex.Hex> = [];
  /** How many entries of the proof were read, and how many digits of the path. */
  let read = 0;
  let depth = 0;
  const broken = (why: string, otherRoot = false) => Result.fail({ why, otherRoot });
  const shape = (why: string) => broken(`its node ${nodes.length} ${why}`);
  const end = (value?: Uint8Array) =>
    read === proof.length
      ? Result.succeed({ value, nodes })
      : broken(`it goes on after its end, with ${proof.length - read} more`);

  if (proof.length === 0 && root.toLowerCase() === EMPTY) return end();
  /** The next node: by its hash, or itself when it is short. */
  let next: Rlp.Item = Bytes.fromDigits(root, 2);
  let inExtension = false;
  for (;;) {
    let node: Rlp.Item = next;
    const given = proof[read];
    if (next instanceof Uint8Array) {
      if (nodes.length > 0 && next.length !== 32) return shape("does not name the next one");
      if (given === undefined) return broken("it stops before its end");
      const bytes = Bytes.whole(given);
      if (bytes === undefined || keccak256(bytes) !== Hex.fromBytes(next)) {
        return read === 0
          ? broken(`it does not start at the root ${root}`, true)
          : broken(`its node ${nodes.length + 1} is not the one that node ${nodes.length} names`);
      }
      const decoded = Rlp.decode(bytes);
      nodes.push(given);
      read++;
      if (Result.isFailure(decoded)) return shape("is not RLP");
      node = decoded.success;
    } else {
      const bytes = Rlp.encode(next);
      const own = Hex.fromBytes(bytes);
      nodes.push(own);
      if (bytes.length >= 32) return shape("is too long to be inside of the one before");
      // some clients also give it as an entry
      if (given?.toLowerCase() === own) read++;
    }

    if (node instanceof Uint8Array) {
      // an empty trie that is given as a node
      return node.length === 0 && nodes.length === 1 ? end() : shape("is no list");
    }
    if (node.length === BRANCH) {
      const value = node[BRANCH - 1]!;
      if (!(value instanceof Uint8Array) || value.length > 0) {
        return shape("is a branch with a value, where no path ends");
      }
      if (depth === DIGITS) return shape("is past the end of the path");
      next = node[Number.parseInt(path[depth++]!, 16)]!;
      if (next instanceof Uint8Array && next.length === 0) return end();
      inExtension = false;
      continue;
    }
    const part = node.length === 2 ? unpacked(node[0]) : undefined;
    if (part === undefined) return shape("is no branch, no extension and no leaf");
    if (inExtension) return shape("follows an extension, and is no branch");
    const { leaf, digits } = part;
    const left = DIGITS - depth;
    // each path has the same length: a leaf ends it, and an extension cannot
    if (leaf ? digits.length !== left : digits.length === 0 || digits.length >= left) {
      return shape(`has ${digits.length} digits of a path that has ${left} left`);
    }
    const content: Rlp.Item = node[1]!;
    const onPath = path.startsWith(digits, depth);
    if (leaf) {
      if (!(content instanceof Uint8Array) || content.length === 0) return shape("has no value");
      return end(onPath ? content : undefined);
    }
    if (!onPath) return end();
    depth += digits.length;
    next = content;
    inExtension = true;
  }
};

/** An integer as a trie holds one, in the fewest bytes. None for any other item. */
export const integer = (item: Rlp.Item | undefined): bigint | undefined =>
  item instanceof Uint8Array && item.length <= 32 && item[0] !== 0 ? Bytes.toUint(item) : undefined;

/** Follows the proof of a slot of 32 bytes, from the root of the storage of its account. */
export const slot = (
  root: Hash,
  key: Uint8Array,
  proof: ReadonlyArray<Hex.Hex>,
): Result.Result<Found<bigint>, Broken> =>
  Result.flatMap(
    walk(root, key, proof),
    ({ value, nodes }): Result.Result<Found<bigint>, Broken> => {
      if (value === undefined) return Result.succeed({ value, nodes });
      const held = integer(Result.getOrUndefined(Rlp.decode(value)));
      // a slot that is set to zero is taken out of the trie
      return held === undefined || held === 0n
        ? Result.fail({ why: "its leaf holds no value of a slot", otherRoot: false })
        : Result.succeed({ value: held, nodes });
    },
  );
