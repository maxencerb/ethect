/**
 * The fields of a transaction, each read back from the item it is in the RLP list. Each reader
 * takes what the writer of the field gives, and nothing else: a number that starts with a zero
 * byte is refused, as a node refuses it.
 */
import { Result } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import * as Bytes from "../bytes.ts";
import { TransactionError } from "../errors.ts";
import type * as Rlp from "../Rlp.ts";
import type { Unsigned } from "../Transaction.ts";
import type { Field } from "./layouts.ts";

/** Reads an item. `name` is the field it is, for the failure that names it. */
type Reader<A> = (name: string, item: Rlp.Item) => Result.Result<A, TransactionError>;

/** Bytes that are no transaction. */
export const unreadable = (message: string) =>
  Result.fail(new TransactionError({ reason: "InvalidBytes", message }));

const bytes: Reader<Uint8Array> = (name, item) =>
  item instanceof Uint8Array ? Result.succeed(item) : unreadable(`${name} is a list`);

export const uint: Reader<bigint> = (name, item) =>
  Result.flatMap(bytes(name, item), (bytes) => {
    if (bytes[0] === 0) return unreadable(`${name} is a number that starts with a zero byte`);
    return bytes.length > 32
      ? unreadable(`${name} is a number of ${bytes.length} bytes: 32 is the most`)
      : Result.succeed(Bytes.toUint(bytes));
  });

/** A number held as one: a nonce, a chain id. */
const count: Reader<number> = (name, item) =>
  Result.flatMap(uint(name, item), (value) =>
    value > BigInt(Number.MAX_SAFE_INTEGER)
      ? unreadable(`${name} is ${value}, more than a number holds exactly`)
      : Result.succeed(Number(value)),
  );

const sized =
  <A extends Hex.Hex>(size: number): Reader<A> =>
  (name, item) =>
    Result.flatMap(bytes(name, item), (bytes) =>
      bytes.length === size
        ? Result.succeed(Hex.fromBytes(bytes) as A)
        : unreadable(`${name} is ${bytes.length} bytes, and not ${size}`),
    );

const address = sized<Address.Address>(20);
const word = sized<Hash.Hash>(32);

/** An integer as hex, the way a node writes the `r` and `s` of an authorization. */
const scalar: Reader<Hex.Hex> = (name, item) =>
  Result.map(uint(name, item), (value): Hex.Hex => `0x${value.toString(16)}`);

/** A list, each of its entries read by `read`. It stops at the first failure. */
const list =
  <A>(read: Reader<A>): Reader<ReadonlyArray<A>> =>
  (name, item) => {
    if (item instanceof Uint8Array) return unreadable(`${name} is not a list`);
    const entries: Array<A> = [];
    for (const [index, each] of item.entries()) {
      const entry = read(`${name}[${index}]`, each);
      if (Result.isFailure(entry)) return Result.fail(entry.failure);
      entries.push(entry.success);
    }
    return Result.succeed(entries);
  };

/** An entry that is a list itself, one reader for each of its members, in order. */
const members =
  <A extends object>(
    readers: ReadonlyArray<{ readonly [K in keyof A]: readonly [K, Reader<A[K]>] }[keyof A]>,
  ): Reader<A> =>
  (name, item) => {
    if (item instanceof Uint8Array || item.length !== readers.length) {
      return unreadable(`${name} is not a list of ${readers.length}`);
    }
    const entry: Partial<A> = {};
    for (const [index, [key, read]] of readers.entries()) {
      const member = read(`${name}.${String(key)}`, item[index]!);
      if (Result.isFailure(member)) return Result.fail(member.failure);
      entry[key] = member.success;
    }
    return Result.succeed(entry as A);
  };

type Entry<Name extends "accessList" | "authorizationList"> = NonNullable<Unsigned[Name]>[number];

/** How each field is read. */
export const readers: { readonly [F in Field]: Reader<Unsigned[F]> } = {
  chainId: count,
  nonce: count,
  gasPrice: uint,
  maxPriorityFeePerGas: uint,
  maxFeePerGas: uint,
  gas: uint,
  // no byte at all is a deployment
  to: (name, item) =>
    item instanceof Uint8Array && item.length === 0
      ? Result.succeed(undefined)
      : address(name, item),
  value: uint,
  data: (name, item) => Result.map(bytes(name, item), Hex.fromBytes),
  accessList: list(
    members<Entry<"accessList">>([
      ["address", address],
      ["storageKeys", list(word)],
    ]),
  ),
  maxFeePerBlobGas: uint,
  blobVersionedHashes: list(word),
  authorizationList: list(
    members<Entry<"authorizationList">>([
      ["chainId", count],
      ["address", address],
      ["nonce", count],
      ["yParity", count],
      ["r", scalar],
      ["s", scalar],
    ]),
  ),
};
