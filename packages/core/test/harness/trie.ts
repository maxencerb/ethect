import type { Address, Hash, Hex } from "../../src/index.ts";
import * as Bytes from "../../src/crypto/bytes.ts";
import * as Rlp from "../../src/crypto/Rlp.ts";
import { keccak256 } from "../../src/primitives/Hash.ts";
import { fromBytes } from "../../src/primitives/Hex.ts";
import type { Proof } from "../../src/rpc.ts";

// Tries as Ethereum builds them, from the values they hold: the other way round from what the
// library does, which only follows a proof. `test/rpc/proof.anvil.test.ts` compares their roots
// with those of a node.

/** The digits of the hash of a key: its path. */
export const pathOf = (key: Hex.Hex): string => keccak256(Bytes.fromDigits(key, 2)).slice(2);

/** The first field of a leaf or of an extension. */
export const packed = (digits: string, leaf: boolean): Uint8Array => {
  const odd = digits.length % 2;
  return Bytes.fromDigits(`${(leaf ? 2 : 0) + odd}${odd === 1 ? "" : "0"}${digits}`);
};

/** What a node holds of another one: its hash, or itself when it is shorter than 32 bytes. */
const named = (node: Rlp.Item): Rlp.Item => {
  const bytes = Rlp.encode(node);
  return bytes.length < 32 ? node : Bytes.fromDigits(keccak256(bytes), 2);
};

const empty = Uint8Array.of();

export type Entry = readonly [path: string, value: Uint8Array];

/** The node that holds these entries, `depth` digits down. */
const nodeOf = (entries: ReadonlyArray<Entry>, depth: number): Rlp.Item => {
  const [[first, value]] = entries as [Entry];
  if (entries.length === 1) return [packed(first.slice(depth), true), value];
  let shared = depth;
  while (entries.every(([path]) => path[shared] === first[shared])) shared++;
  if (shared > depth) {
    return [packed(first.slice(depth, shared), false), named(nodeOf(entries, shared))];
  }
  const children = Array.from({ length: 16 }, (_, digit) => {
    const below = entries.filter(([path]) => path[depth] === digit.toString(16));
    return below.length === 0 ? empty : named(nodeOf(below, depth + 1));
  });
  return [...children, empty];
};

export interface Trie {
  readonly root: Hash.Hash;
  /** The proof of a path, as Geth gives it: the nodes that are not inside of another one. */
  readonly prove: (path: string) => ReadonlyArray<Hex.Hex>;
}

/** The trie of these values, each by its path. */
export const trie = (entries: ReadonlyArray<Entry>): Trie => {
  if (entries.length === 0) {
    return { root: keccak256(Rlp.encode(empty)), prove: () => [] };
  }
  const root = keccak256(Rlp.encode(nodeOf(entries, 0)));
  const prove = (path: string) => {
    const proof: Array<Hex.Hex> = [];
    let depth = 0;
    let under = entries;
    let own = true;
    while (under.length > 0) {
      const bytes = Rlp.encode(nodeOf(under, depth));
      if (own || bytes.length >= 32) proof.push(fromBytes(bytes));
      own = false;
      if (under.length === 1) break;
      const [[first]] = under as [Entry];
      let shared = depth;
      while (under.every(([other]) => other[shared] === first[shared])) shared++;
      if (shared > depth) {
        if (!path.startsWith(first.slice(depth, shared), depth)) break;
        depth = shared;
      } else {
        const digit = path[depth++];
        under = under.filter(([other]) => other[depth - 1] === digit);
      }
    }
    return proof;
  };
  return { root, prove };
};

/** The key of a slot. */
export const wordOf = (value: bigint): Hex.Hex => `0x${value.toString(16).padStart(64, "0")}`;

/** The storage of an account: its slots, without those that hold zero. */
export const storage = (slots: ReadonlyMap<bigint, bigint>): Trie =>
  trie(
    [...slots]
      .filter(([, value]) => value !== 0n)
      .map(([slot, value]) => [pathOf(wordOf(slot)), Rlp.encode(Bytes.fromUint(value))] as const),
  );

export interface Account {
  readonly nonce: number;
  readonly balance: bigint;
  readonly codeHash: Hash.Hash;
  readonly slots: ReadonlyMap<bigint, bigint>;
}

/** The accounts of a state, and what `eth_getProof` answers about it. */
export const state = (accounts: ReadonlyMap<Address.Address, Account>) => {
  const built = new Map(
    [...accounts].map(([address, account]) => [
      address,
      { ...account, storage: storage(account.slots) },
    ]),
  );
  const { root, prove } = trie(
    [...built].map(([address, { nonce, balance, codeHash, storage }]) => [
      pathOf(address),
      Rlp.encode([
        Bytes.fromUint(BigInt(nonce)),
        Bytes.fromUint(balance),
        Bytes.fromDigits(storage.root, 2),
        Bytes.fromDigits(codeHash, 2),
      ]),
    ]),
  );
  const none = {
    nonce: 0,
    balance: 0n,
    codeHash: `0x${"00".repeat(32)}` as Hash.Hash,
    slots: new Map<bigint, bigint>(),
    storage: { root: `0x${"00".repeat(32)}` as Hash.Hash, prove: (): ReadonlyArray<Hex.Hex> => [] },
  };
  return {
    root,
    getProof: (address: Address.Address, slots: ReadonlyArray<bigint>): Proof.Proof => {
      const { nonce, balance, codeHash, storage, slots: held } = built.get(address) ?? none;
      return {
        address,
        nonce,
        balance,
        codeHash,
        storageHash: storage.root,
        accountProof: prove(pathOf(address)),
        storageProof: slots.map((slot) => ({
          key: wordOf(slot),
          value: held.get(slot) ?? 0n,
          proof: storage.prove(pathOf(wordOf(slot))),
        })),
      };
    },
  };
};
