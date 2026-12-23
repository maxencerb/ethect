/*!
 * Ported from @scure/bip32.
 *
 * The MIT License (MIT)
 *
 * Copyright (c) 2022 Patricio Palladino, Paul Miller (paulmillr.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the “Software”), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
/**
 * BIP-32: the private key at a path of a seed. The keys of a seed are a tree. Each has a chain
 * code beside it, and the two give its children, by index: a hardened one, `44'`, is derived
 * from the private key, any other from the public one.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { Result } from "effect";
import * as Bytes from "../crypto/bytes.ts";
import { MnemonicError } from "./errors.ts";

/** A key of the tree, and the chain code its children are derived with. */
interface Node {
  readonly key: Uint8Array;
  readonly chainCode: Uint8Array;
}

/** What the first hardened index is written as in the bytes that are hashed: `0'`. */
const HARDENED = 2 ** 31;

/** `m`, then at most 255 indexes: the depth of a key is one byte in BIP-32. */
const PATH_REGEXP = /^m(?:\/\d+'?){0,255}$/;

const invalid = (reason: MnemonicError["reason"], message: string) =>
  new MnemonicError({ reason, message });

/** The indexes of a path, a hardened one 2^31 higher. */
const indexesOf = (path: string): Result.Result<ReadonlyArray<number>, MnemonicError> => {
  const indexes = path
    .split("/")
    .slice(1)
    .map((part) => ({
      index: Number.parseInt(part, 10),
      hardened: part.endsWith("'"),
    }));
  return PATH_REGEXP.test(path) && indexes.every(({ index }) => index < HARDENED)
    ? Result.succeed(indexes.map(({ index, hardened }) => (hardened ? HARDENED + index : index)))
    : Result.fail(
        invalid(
          "InvalidPath",
          `Expected a path such as m/44'/60'/0'/0/0, each index below 2^31, got ${path}`,
        ),
      );
};

/** The two halves of a hash: a key, or what is added to one, then a chain code. */
const halves = (key: Uint8Array, data: Uint8Array): readonly [Uint8Array, Uint8Array] => {
  const hash = hmac(sha512, key, data);
  return [hash.subarray(0, 32), hash.subarray(32)];
};

/**
 * A private key plus `tweak`, on the curve. There is none, about once in 2^127, when `tweak` is
 * not below the order or when the sum is zero.
 */
export const tweaked = (key: Uint8Array, tweak: Uint8Array): Uint8Array | undefined => {
  const { Fn } = secp256k1.Point;
  const added = Fn.fromBytes(tweak, true);
  if (!Fn.isValid(added)) return undefined;
  const sum = Fn.add(Fn.fromBytes(key), added);
  return Fn.is0(sum) ? undefined : Fn.toBytes(sum);
};

const child = ({ key, chainCode }: Node, index: number): Node | undefined => {
  const parent =
    index >= HARDENED ? Bytes.concat([Uint8Array.of(0), key]) : secp256k1.getPublicKey(key, true);
  const at = Bytes.fromDigits(index.toString(16).padStart(8, "0"));
  const [tweak, childCode] = halves(chainCode, Bytes.concat([parent, at]));
  const childKey = tweaked(key, tweak);
  return childKey && { key: childKey, chainCode: childCode };
};

/** The root of the tree of a seed. */
const root = (seed: Uint8Array): Result.Result<Node, MnemonicError> => {
  if (seed.length < 16 || seed.length > 64)
    return Result.fail(
      invalid("InvalidSeed", `Expected a seed of 16 to 64 bytes, got ${seed.length}`),
    );
  const [key, chainCode] = halves(new TextEncoder().encode("Bitcoin seed"), seed);
  return secp256k1.utils.isValidSecretKey(key)
    ? Result.succeed({ key, chainCode })
    : Result.fail(invalid("InvalidSeed", "The seed gives no key: take another one"));
};

/** The private key at `path`. */
export const derived = (seed: Uint8Array, path: string): Result.Result<Uint8Array, MnemonicError> =>
  Result.gen(function* () {
    const indexes = yield* indexesOf(path);
    let node = yield* root(seed);
    for (const index of indexes) {
      node = yield* Result.fromNullishOr(child(node, index), () =>
        invalid("InvalidPath", `There is no key at ${path}: BIP-32 says to take the next index`),
      );
    }
    return node.key;
  });
