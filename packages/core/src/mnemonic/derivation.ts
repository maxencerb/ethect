/*! Ported from @scure/bip32, The MIT License (MIT), Copyright (c) 2022 Patricio Palladino, Paul Miller (paulmillr.com): the notice is in phrase.ts. */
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
export interface Node {
  readonly key: Uint8Array;
  readonly chainCode: Uint8Array;
}

/** What the first hardened index is written as in the bytes that are hashed: `0'`. */
export const HARDENED = 2 ** 31;

/** `m`, then at most 255 indexes: the depth of a key is one byte in BIP-32. */
const PATH_REGEXP = /^m(?:\/\d+'?){0,255}$/;

/** Text a mistyped path is made of. Anything else could be a secret in the wrong place. */
const LIKE_A_PATH_REGEXP = /^[\dmMhH'/.-]*$/;

export const invalid = (reason: MnemonicError["reason"], message: string) =>
  new MnemonicError({ reason, message });

/** The indexes of a path, a hardened one 2^31 higher. */
export const indexesOf = (path: string): Result.Result<ReadonlyArray<number>, MnemonicError> => {
  if (typeof path !== "string")
    return Result.fail(
      invalid({ _tag: "InvalidPath" }, "Expected a path such as m/44'/60'/0'/0/0, got no text"),
    );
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
          { _tag: "InvalidPath" },
          `Expected a path such as m/44'/60'/0'/0/0, each index below 2^31, got ${LIKE_A_PATH_REGEXP.test(path) ? path : "text with other characters"}`,
        ),
      );
};

/** Bytes a key could be read from are not left behind once they were used. */
export const wipe = (...secrets: ReadonlyArray<Uint8Array>) => {
  for (const secret of secrets) secret.fill(0);
};

/** An index as BIP-32 hashes it and writes it down: 4 bytes. */
export const indexBytes = (index: number): Uint8Array =>
  Bytes.fromDigits(index.toString(16).padStart(8, "0"));

/** The two halves of a hash: a key, or what is added to one, then a chain code. */
const halves = (key: Uint8Array, data: Uint8Array): readonly [Uint8Array, Uint8Array] => {
  const hash = hmac(sha512, key, data);
  return [hash.subarray(0, 32), hash.subarray(32)];
};

/**
 * What a child is made with: what is added to the key of its parent, and its own chain code.
 * `parent` is 33 bytes: the public key, or for a hardened index a zero and the private one.
 */
export const step = (
  chainCode: Uint8Array,
  parent: Uint8Array,
  index: number,
): readonly [tweak: Uint8Array, chainCode: Uint8Array] => {
  const data = Bytes.concat([parent, indexBytes(index)]);
  const made = halves(chainCode, data);
  wipe(data);
  return made;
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

/** The child of a private key at an index. */
export const child = ({ key, chainCode }: Node, index: number): Node | undefined => {
  const parent =
    index >= HARDENED ? Bytes.concat([Uint8Array.of(0), key]) : secp256k1.getPublicKey(key, true);
  const [tweak, childCode] = step(chainCode, parent, index);
  const childKey = tweaked(key, tweak);
  wipe(parent, tweak);
  return childKey && { key: childKey, chainCode: childCode };
};

/** The root of the tree of a seed. */
export const root = (seed: Uint8Array): Result.Result<Node, MnemonicError> => {
  if (seed.length < 16 || seed.length > 64)
    return Result.fail(
      invalid({ _tag: "InvalidSeed" }, `Expected a seed of 16 to 64 bytes, got ${seed.length}`),
    );
  if (seed.every((byte) => byte === 0))
    return Result.fail(
      invalid(
        { _tag: "InvalidSeed" },
        "Every byte of the seed is zero: it was wiped, or never filled",
      ),
    );
  const [key, chainCode] = halves(new TextEncoder().encode("Bitcoin seed"), seed);
  return secp256k1.utils.isValidSecretKey(key)
    ? Result.succeed({ key, chainCode })
    : Result.fail(invalid({ _tag: "InvalidSeed" }, "The seed gives no key: take another one"));
};

/** Goes down a path from `top`. `leaves` is told of each parent, and whether it is the last. */
export const under = <N>(
  top: N,
  path: string,
  childOf: (node: N, index: number) => N | undefined,
  leaves: (node: N, isLast: boolean) => void,
): Result.Result<N, MnemonicError> =>
  Result.gen(function* () {
    let node = top;
    const indexes = yield* indexesOf(path);
    for (const [at, index] of indexes.entries()) {
      const next = childOf(node, index);
      leaves(node, at === indexes.length - 1);
      node = yield* Result.fromNullishOr(next, () =>
        invalid(
          { _tag: "InvalidPath" },
          `There is no key at ${path}: BIP-32 says to take the next index`,
        ),
      );
    }
    return node;
  });

/** The private key at `path`. The caller wipes it. */
export const derived = (seed: Uint8Array, path: string): Result.Result<Uint8Array, MnemonicError> =>
  Result.gen(function* () {
    yield* indexesOf(path);
    const { key, chainCode } = yield* under(yield* root(seed), path, child, (node) =>
      wipe(node.key, node.chainCode),
    );
    wipe(chainCode);
    return key;
  });
