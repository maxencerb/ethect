import { assert, describe, it } from "@effect/vitest";
import * as Bounded from "../../src/internal/bounded.ts";

/** The keys held, oldest first. */
const keys = <K, V>(bounded: Bounded.Bounded<K, V>) => [...bounded.entries.keys()];

/** A map of `capacity` that was given `keys`, in order, each worth its index. */
const given = (capacity: number, ...added: ReadonlyArray<string>) => {
  const bounded = Bounded.make<string, number>(capacity);
  added.forEach((key, index) => Bounded.set(bounded, key, index));
  return bounded;
};

describe("a bounded map", () => {
  it("holds what it is given, up to its capacity", () => {
    const bounded = given(3, "a", "b", "c");
    assert.deepStrictEqual(
      ["a", "b", "c", "d"].map((key) => Bounded.get(bounded, key)),
      [0, 1, 2, undefined],
    );
  });

  it("drops the oldest first when one is too many, and again and again", () => {
    const bounded = given(2, "a", "b", "c");
    assert.deepStrictEqual(keys(bounded), ["b", "c"]);
    assert.isUndefined(Bounded.get(bounded, "a"));
    for (const key of ["d", "e", "f", "g", "h"]) Bounded.set(bounded, key, 0);
    assert.deepStrictEqual(keys(bounded), ["g", "h"]);
  });

  it("is not changed by a read: the oldest is still the one added first", () => {
    const bounded = given(2, "a", "b");
    assert.strictEqual(Bounded.get(bounded, "a"), 0);
    Bounded.set(bounded, "c", 2);
    assert.deepStrictEqual(keys(bounded), ["b", "c"]);
  });

  it("holds one value per key: a key set again keeps its place", () => {
    const bounded = given(2, "a", "b", "a");
    assert.deepStrictEqual(keys(bounded), ["a", "b"]);
    assert.strictEqual(Bounded.get(bounded, "a"), 2);
    Bounded.set(bounded, "c", 3);
    assert.deepStrictEqual(keys(bounded), ["b", "c"]);
  });

  it("holds nothing when it has room for nothing", () => {
    const bounded = given(0, "a", "b");
    assert.deepStrictEqual(keys(bounded), []);
  });

  it("holds 8,192 checksums, as the one of addresses does, and drops the oldest", () => {
    const bounded = Bounded.make<number, number>(8192);
    for (let key = 0; key < 10_000; key++) Bounded.set(bounded, key, key);
    assert.strictEqual(bounded.entries.size, 8192);
    assert.isUndefined(Bounded.get(bounded, 10_000 - 8193));
    assert.strictEqual(Bounded.get(bounded, 10_000 - 8192), 10_000 - 8192);
  });
});
