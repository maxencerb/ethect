/**
 * Extended keys, the part of BIP-32 that is written down: a key, the chain code that gives its
 * children, and where it is in the tree. `xprv…` holds a private key and is a secret. `xpub…` holds
 * the public one, and gives the public key of each child that is not hardened.
 *
 * ```text
 * 4 bytes    the version: which of the two it is
 * 1          its depth, 0 for the root
 * 4          the first bytes of RIPEMD-160(SHA-256(public key of its parent)), 0 for the root
 * 4          its index, 0 for the root
 * 32         the chain code
 * 33         the public key, or a zero and the private one
 * 4          the first bytes of SHA-256(SHA-256(all of the above))
 * ```
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Predicate, Result } from "effect";
import { addressOf } from "../crypto/addressOf.ts";
import * as Bytes from "../crypto/bytes.ts";
import type * as Address from "../primitives/Address.ts";
import * as Hex from "../primitives/Hex.ts";
import {
  child,
  HARDENED,
  indexBytes,
  indexesOf,
  invalid,
  type Node,
  root,
  step,
  under,
  wipe,
} from "./derivation.ts";
import type { MnemonicError } from "./errors.ts";

type Read<A> = Result.Result<A, MnemonicError>;
type Point = InstanceType<typeof secp256k1.Point>;

/** Where a key is in the tree: 9 bytes, its depth, its parent and its index. */
type Place = Uint8Array;

/** A public key of the tree, and the chain code its children are derived with. */
interface PublicNode {
  readonly point: Point;
  readonly chainCode: Uint8Array;
}

const VERSIONS = { xpub: "0488b21e", xprv: "0488ade4" } as const;
const SAID = { xpub: "an extended public key", xprv: "an extended private key" } as const;

/** The digits of base 58: no 0, O, I or l, which look alike. */
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const checksum = (bytes: Uint8Array) => sha256(sha256(bytes)).subarray(0, 4);

/** The text of an extended key: always 111 characters, since a version starts with no zero. */
const written = (kind: "xpub" | "xprv", parts: ReadonlyArray<Uint8Array>): string => {
  const bytes = Bytes.concat([Bytes.fromDigits(VERSIONS[kind]), ...parts]);
  const whole = Bytes.concat([bytes, checksum(bytes)]);
  let left = BigInt(Hex.fromBytes(whole));
  wipe(bytes, whole);
  let text = "";
  for (; left > 0n; left /= 58n) text = DIGITS[Number(left % 58n)] + text;
  return text;
};

/** Says what is wrong, and never what was given: it may be a secret in the wrong place. */
const refused = (message: string) => Result.fail(invalid({ _tag: "InvalidExtendedKey" }, message));

/** The parts of an extended key of this kind, once its checksum holds. */
const parts = (kind: "xpub" | "xprv", text: unknown) => {
  const expected = `Expected ${SAID[kind]}: 111 characters that start with ${kind}`;
  if (!Predicate.isString(text)) return refused(`${expected}, got no text`);
  if (kind === "xpub" && text.startsWith("xprv"))
    return refused(`${expected}, got an extended private key. It is a secret: keep it from here`);
  if (!text.startsWith(kind)) return refused(expected);
  if (text.length !== 111) return refused(`${expected}, got ${text.length}`);
  let value = 0n;
  for (const digit of text) {
    const at = DIGITS.indexOf(digit);
    if (at < 0) return refused(`${expected}, and one of them is no character of base 58`);
    value = value * 58n + BigInt(at);
  }
  const bytes = Bytes.fromDigits(value.toString(16).padStart(164, "0"));
  const held = bytes.subarray(0, 78);
  const place = held.subarray(4, 13);
  const wrong =
    Hex.fromBytes(checksum(held)) !== Hex.fromBytes(bytes.subarray(78))
      ? `The checksum of ${SAID[kind]} is wrong: a character of it was changed`
      : Hex.fromBytes(held.subarray(0, 4)) !== `0x${VERSIONS[kind]}`
        ? expected
        : place[0] === 0 && place.some((byte) => byte !== 0)
          ? "The extended key says that it is the root, and that it has a parent"
          : undefined;
  if (wrong === undefined)
    return Result.succeed({ place, chainCode: held.subarray(13, 45), key: held.subarray(45) });
  // a mistyped private key is nearly one
  wipe(bytes);
  return refused(wrong);
};

/** An extended private key, read. The caller wipes its key and its chain code. */
const readPrivate = (text: unknown): Read<Node & { readonly place: Place }> =>
  Result.flatMap(parts("xprv", text), ({ place, chainCode, key }) => {
    if (key[0] === 0 && secp256k1.utils.isValidSecretKey(key.subarray(1)))
      return Result.succeed({ place, chainCode, key: key.subarray(1) });
    wipe(key, chainCode);
    return refused("The extended private key holds no private key");
  });

/** An extended public key, read. */
const readPublic = (text: unknown): Read<PublicNode & { readonly place: Place }> =>
  Result.flatMap(parts("xpub", text), ({ place, chainCode, key }) =>
    Result.match(
      Result.try(() => secp256k1.Point.fromBytes(key)),
      {
        onFailure: () => refused("The extended public key holds no point of secp256k1"),
        onSuccess: (point) => Result.succeed({ place, chainCode, point }),
      },
    ),
  );

/**
 * A public key plus `tweak` times the generator: the public key of the private one plus `tweak`.
 * There is none, about once in 2^127, when `tweak` is not below the order or when the sum is zero.
 */
export const shifted = (point: Point, tweak: Uint8Array): Point | undefined => {
  const { BASE, Fn } = secp256k1.Point;
  const added = Fn.fromBytes(tweak, true);
  if (!Fn.isValid(added)) return undefined;
  const sum = point.add(BASE.multiplyUnsafe(added));
  return sum.is0() ? undefined : sum;
};

const publicChild = ({ point, chainCode }: PublicNode, index: number): PublicNode | undefined => {
  const [tweak, childCode] = step(chainCode, point.toBytes(true), index);
  const childPoint = shifted(point, tweak);
  return childPoint && { point: childPoint, chainCode: childCode };
};

/**
 * Where the last key of a path is, under a key at `top`. `parent` is the public key right above it, and
 * is there when the path has an index.
 */
const placeOf = (
  top: Place,
  indexes: ReadonlyArray<number>,
  parent: Uint8Array | undefined,
): Place => {
  if (parent === undefined) return top;
  const depth = Uint8Array.of(top[0]! + indexes.length);
  return Bytes.concat([
    depth,
    ripemd160(sha256(parent)).subarray(0, 4),
    indexBytes(indexes.at(-1)!),
  ]);
};

/** The indexes of a path under a key: the depth of the last one is a byte too. */
const indexesUnder = (place: Place, path: string): Read<ReadonlyArray<number>> =>
  Result.filterOrFail(
    indexesOf(path),
    ({ length }) => place[0]! + length <= 255,
    () =>
      invalid(
        { _tag: "InvalidPath" },
        `The key is at the depth ${place[0]}, and ${path} goes below 255, the last one of BIP-32`,
      ),
  );

const ROOT: Place = new Uint8Array(9);

/** The extended private key at a path of a seed. */
export const xprvOf = (seed: Uint8Array, path: string): Read<string> =>
  Result.gen(function* () {
    const indexes = yield* indexesOf(path);
    let parent: Uint8Array | undefined;
    const { key, chainCode } = yield* under(yield* root(seed), path, child, (node, isLast) => {
      if (isLast) parent = secp256k1.getPublicKey(node.key, true);
      wipe(node.key, node.chainCode);
    });
    const text = written("xprv", [
      placeOf(ROOT, indexes, parent),
      chainCode,
      Uint8Array.of(0),
      key,
    ]);
    wipe(key, chainCode);
    return text;
  });

/** The extended public key of an extended private one: the same place of the tree. */
export const xpubOf = (xprv: unknown): Read<string> =>
  Result.map(readPrivate(xprv), ({ place, chainCode, key }) => {
    const text = written("xpub", [place, chainCode, secp256k1.getPublicKey(key, true)]);
    wipe(key, chainCode);
    return text;
  });

/** The private key at a path under an extended private key. The caller wipes it. */
export const keyUnder = (xprv: unknown, path: string): Read<Uint8Array> =>
  Result.gen(function* () {
    yield* indexesOf(path);
    const top = yield* readPrivate(xprv);
    const leaves = (node: Node) => wipe(node.key, node.chainCode);
    const indexes = indexesUnder(top.place, path);
    if (Result.isFailure(indexes)) leaves(top);
    yield* indexes;
    const { key, chainCode } = yield* under<Node>(top, path, child, leaves);
    wipe(chainCode);
    return key;
  });

/** The extended public key at a path under another one. */
export const xpubUnder = (xpub: unknown, path: string): Read<string> =>
  Result.gen(function* () {
    const top = yield* readPublic(xpub);
    const indexes = yield* indexesUnder(top.place, path);
    if (indexes.some((index) => index >= HARDENED))
      return yield* Result.fail(
        invalid(
          { _tag: "Hardened" },
          `${path} has a hardened index, one with ', and a public key does not give it: derive it from the phrase, where that is`,
        ),
      );
    let parent: Uint8Array | undefined;
    const { point, chainCode } = yield* under<PublicNode>(
      top,
      path,
      publicChild,
      (node, isLast) => {
        if (isLast) parent = node.point.toBytes(true);
      },
    );
    return written("xpub", [placeOf(top.place, indexes, parent), chainCode, point.toBytes(true)]);
  });

/** The address of the child at an index of an extended public key. */
export const addressUnder = (xpub: unknown, index: number): Read<Address.Address> =>
  Result.gen(function* () {
    const top = yield* readPublic(xpub);
    if (!(Number.isInteger(index) && index >= 0 && index < HARDENED))
      return yield* Result.fail(
        invalid(
          { _tag: "InvalidPath" },
          `Expected an index from 0 to ${HARDENED - 1}, got ${Predicate.isNumber(index) ? index : typeof index}`,
        ),
      );
    const { point } = yield* Result.andThen(indexesUnder(top.place, `m/${index}`), () =>
      under<PublicNode>(top, `m/${index}`, publicChild, () => {}),
    );
    return addressOf(point.toBytes(false).subarray(1));
  });
