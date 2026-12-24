import { assert, describe, it } from "@effect/vitest";
import { Result } from "effect";
import type { Hash, Hex } from "../../src/index.ts";
import * as Bytes from "../../src/crypto/bytes.ts";
import * as Rlp from "../../src/crypto/Rlp.ts";
import * as Trie from "../../src/crypto/Trie.ts";
import { keccak256 } from "../../src/primitives/Hash.ts";
import { fromBytes } from "../../src/primitives/Hex.ts";
import { type Entry, packed, pathOf, trie, wordOf } from "../harness/trie.ts";

const key = wordOf(7n);
const path = pathOf(key);
const bytes = Bytes.fromDigits(key, 2);
const one = Uint8Array.of(1);
const none = Uint8Array.of();

/** A path that is the one of the key for `shared` digits, then another one. */
const beside = (shared: number, by = 5): string =>
  path.slice(0, shared) +
  ((Number.parseInt(path[shared]!, 16) + by) % 16).toString(16) +
  "7".repeat(63 - shared);

const hashed = (node: Rlp.Item) => Bytes.fromDigits(keccak256(Rlp.encode(node)), 2);
const written = (...nodes: ReadonlyArray<Rlp.Item>) =>
  nodes.map((node) => fromBytes(Rlp.encode(node)));

/** A branch with one child on the path, `depth` digits down. */
const branch = (depth: number, child: Rlp.Item, value: Rlp.Item = none): Rlp.Item =>
  Array.from({ length: 17 }, (_, digit) =>
    digit === 16 ? value : digit === Number.parseInt(path[depth]!, 16) ? child : none,
  );

/** Follows nodes written by hand, from the hash of the first one. */
const follow = (...nodes: ReadonlyArray<Hex.Hex>) =>
  Trie.walk(keccak256(Bytes.fromDigits(nodes[0]!, 2)), bytes, nodes);

const whyOf = <A>(result: Result.Result<A, Trie.Broken>): string => {
  assert.isTrue(Result.isFailure(result));
  return Result.isFailure(result) ? result.failure.why : "";
};

describe("Trie.walk", () => {
  // the leaf is inside of its branch from 8 digits on, and the branch itself from 62
  const depths = Array.from({ length: 64 }, (_, shared) => shared);
  it.each(depths)("finds a value and its absence, %i digits down", (shared) => {
    const others: ReadonlyArray<Entry> = [
      [beside(shared), one],
      [beside(shared, 7), one],
      [beside(0, 3), one],
    ];
    const held = trie([[path, one], ...others]);
    const found = Result.getOrThrow(Trie.walk(held.root, bytes, held.prove(path)));
    assert.deepStrictEqual(found.value, one);
    // each node is an entry, and the hash of the first is the root
    assert.strictEqual(keccak256(Bytes.fromDigits(found.nodes[0]!, 2)), held.root);
    assert.isAtLeast(found.nodes.length, held.prove(path).length);
    // some clients give the nodes that are inside of others as entries: the same is found
    assert.deepStrictEqual(Trie.walk(held.root, bytes, found.nodes), Result.succeed(found));

    const without = trie(others);
    const absent = Trie.walk(without.root, bytes, without.prove(path));
    assert.isUndefined(Result.getOrThrow(absent).value);
  });

  it("reads an empty trie, with no node or with the one of nothing", () => {
    const empty = { value: undefined, nodes: [] };
    assert.deepStrictEqual(Trie.walk(Trie.EMPTY, bytes, []), Result.succeed(empty));
    assert.strictEqual(trie([]).root, Trie.EMPTY);
    const upper = `0x${Trie.EMPTY.slice(2).toUpperCase()}` as Hash.Hash;
    assert.deepStrictEqual(Trie.walk(upper, bytes, []), Result.succeed(empty));
    assert.deepStrictEqual(
      Trie.walk(Trie.EMPTY, bytes, ["0x80"]),
      Result.succeed({ value: undefined, nodes: ["0x80"] }),
    );
  });

  const leaf = (depth: number, value: Rlp.Item = one): Rlp.Item => [
    packed(path.slice(depth), true),
    value,
  ];
  const long = new Uint8Array(40).fill(1);
  const far = leaf(1, long);
  /** An extension over `length` digits, from `depth` down. */
  const over = (depth: number, length: number, child: Rlp.Item): Rlp.Item => [
    packed(path.slice(depth, depth + length), false),
    child,
  ];
  const marked = (mark: string, node: Rlp.Item = one): Rlp.Item => [
    Bytes.fromDigits(mark + path),
    node,
  ];
  const upper = branch(0, hashed(far));
  const last = branch(63, hashed(branch(0, hashed(far))));
  const nothing = Bytes.fromDigits(Trie.EMPTY, 2);
  /** Exactly 32 bytes once written, which is what a hash is for. */
  const exact: Rlp.Item = [Uint8Array.of(0x20), new Uint8Array(29).fill(1)];

  it("writes a node of 32 bytes for the next test", () => {
    assert.strictEqual(Rlp.encode(exact).length, 32);
  });

  // the hashes are right in each: only the shape is wrong
  it.each<[string, ReadonlyArray<Hex.Hex>, string]>([
    [
      "a branch with a value",
      written(branch(0, hashed(far), one), far),
      "1 is a branch with a value",
    ],
    [
      "a list in the place of that value",
      written(branch(0, hashed(far), []), far),
      "1 is a branch",
    ],
    ["a leaf that is too short", written(leaf(1)), "1 has 63 digits of a path that has 64 left"],
    [
      "a leaf that is too long",
      written(branch(0, hashed(leaf(0, long))), leaf(0, long)),
      "2 has 64 digits of a path that has 63 left",
    ],
    ["a leaf with no value", written(leaf(0, none)), "1 has no value"],
    ["a leaf with a list for its value", written(leaf(0, [one])), "1 has no value"],
    [
      "an extension where the leaf should be",
      written(over(0, 64, hashed(far)), far),
      "1 has 64 digits",
    ],
    ["an extension over nothing", written(over(0, 0, hashed(far)), far), "1 has 0 digits"],
    [
      "an extension after an extension",
      written(over(0, 2, hashed(over(2, 40, hashed(upper)))), over(2, 40, hashed(upper)), upper),
      "2 follows an extension",
    ],
    [
      "a leaf after an extension",
      written(over(0, 2, hashed(leaf(2, long))), leaf(2, long)),
      "2 follows an extension",
    ],
    ["an extension to nothing", written(over(0, 2, none)), "1 does not name the next one"],
    [
      "a child of 31 bytes",
      written(branch(0, new Uint8Array(31).fill(9))),
      "1 does not name the next one",
    ],
    [
      "a child of 33 bytes",
      written(branch(0, new Uint8Array(33).fill(9))),
      "1 does not name the next one",
    ],
    ["a long node inside of another", written(branch(0, far)), "2 is too long to be inside"],
    ["a node of three fields", written([one, one, one]), "1 is no branch"],
    ["a node of no field", written([]), "1 is no branch"],
    ["bytes for a node", written(long), "1 is no list"],
    ["a mark that is none", written(marked("40")), "1 is no branch"],
    ["a filler that is no zero", written(marked("21")), "1 is no branch"],
    ["a filler of an extension that is no zero", written(marked("01")), "1 is no branch"],
    [
      "a node of 32 bytes inside of another",
      written(branch(0, exact)),
      "2 is too long to be inside",
    ],
    ["an empty trie inside of another", [...written(branch(0, nothing)), "0x80"], "2 is no list"],
    [
      "a branch after the last digit",
      written(over(0, 63, hashed(last)), last, branch(0, hashed(far))),
      "3 is past the end of the path",
    ],
    ["a list for a path", written([[one], one]), "1 is no branch"],
    ["an empty path", written([none, one]), "1 is no branch"],
    ["bytes after a node", [`${written(leaf(0))[0]!}00`], "1 is not RLP"],
    // a length of one byte written in two, as `f8` does for less than 56
    [
      "RLP that is not canonical",
      [`0xf8${written(leaf(0))[0]!.slice(4)}`.replace("0xf8", "0xf823") as Hex.Hex],
      "1 is not RLP",
    ],
    ["no byte", ["0x"], "1 is not RLP"],
  ])("refuses %s", (_, nodes, why) => {
    assert.include(whyOf(follow(...nodes)), `its node ${why}`);
  });

  it("refuses nodes that are missing, in excess, out of order or half written", () => {
    const { root, prove } = trie([
      [path, long],
      [beside(3), long],
      [beside(0), long],
    ]);
    const proof = prove(path);
    assert.strictEqual(proof.length, 4);
    const why = (nodes: ReadonlyArray<Hex.Hex>) => whyOf(Trie.walk(root, bytes, nodes));
    assert.strictEqual(why([]), "it stops before its end");
    assert.strictEqual(why(proof.slice(0, -1)), "it stops before its end");
    assert.strictEqual(
      why([...proof, ...proof.slice(-2)]),
      "it goes on after its end, with 2 more",
    );
    assert.strictEqual(why(proof.slice(1)), `it does not start at the root ${root}`);
    assert.strictEqual(
      why(proof.with(2, proof[1]!)),
      "its node 3 is not the one that node 2 names",
    );
    assert.include(
      why(proof.with(1, proof[1]!.slice(0, -1) as Hex.Hex)),
      "its node 2 is not the one",
    );
    assert.include(
      whyOf(Trie.walk("0x12" as Hash.Hash, bytes, proof)),
      "does not start at the root",
    );
  });
});

describe("Trie.slot", () => {
  const holding = (value: Rlp.Item) => {
    const { root, prove } = trie([[path, Rlp.encode(value)]]);
    return Trie.slot(root, bytes, prove(path));
  };
  it("reads what a leaf holds", () => {
    const most = 2n ** 256n - 1n;
    for (const value of [1n, 0x7fn, 0x80n, 0xffffn, most]) {
      assert.strictEqual(Result.getOrThrow(holding(Bytes.fromUint(value))).value, value);
    }
  });
  it.each<[string, Rlp.Item]>([
    ["zero", none],
    ["a leading zero", Uint8Array.of(0, 1)],
    ["33 bytes", new Uint8Array(33).fill(1)],
    ["a list", [one]],
  ])("refuses %s", (_, value) => {
    assert.strictEqual(whyOf(holding(value)), "its leaf holds no value of a slot");
  });
});
