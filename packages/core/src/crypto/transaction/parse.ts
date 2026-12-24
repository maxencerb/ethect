/** Bytes to the transaction they are, and to its signature when they hold one. */
import { Result } from "effect";
import * as Hex from "../../primitives/Hex.ts";
import type { TransactionError } from "../errors.ts";
import * as Rlp from "../Rlp.ts";
import type { Signature } from "../Signature.ts";
import type { Parsed, Unsigned } from "../Transaction.ts";
import { layouts, problemOf, type Type, typeOfByte, unsupported } from "./layouts.ts";
import { readers, uint, unreadable } from "./read.ts";
import * as V from "./v.ts";

/** The type bytes are of, from the first of them (EIP-2718). */
const typeOf = (bytes: Uint8Array): Result.Result<Type, TransactionError> => {
  const [first] = bytes;
  if (first === undefined) return unreadable("There are no bytes to read");
  const type = typeOfByte(first);
  if (type !== undefined) return Result.succeed(type);
  const name = Hex.fromBytes(bytes.subarray(0, 1));
  return first >= 0x80
    ? unreadable(`${name} starts neither a type nor a list`)
    : unsupported(name, "read");
};

/** What the end of the list says: who signed, and in a legacy transaction for which chain. */
interface Ending {
  readonly chain?: { readonly chainId: number | undefined };
  readonly signature: Signature | undefined;
}

/** The three items after the fields of a transaction, or none. */
const endingOf = (
  type: Type,
  items: ReadonlyArray<Rlp.Item>,
): Result.Result<Ending, TransactionError> => {
  const [first, second, third] = items;
  // not signed, a legacy transaction for no chain ends with its fields too
  if (first === undefined || second === undefined || third === undefined) {
    return Result.succeed({
      ...(type === "legacy" && { chain: { chainId: undefined } }),
      signature: undefined,
    });
  }
  return Result.gen(function* () {
    const v = yield* uint(type === "legacy" ? "v" : "yParity", first);
    const r = yield* uint("r", second);
    const s = yield* uint("s", third);
    // what is signed for a chain ends with it and two zeros (EIP-155)
    if (type === "legacy" && r === 0n && s === 0n) {
      return { chain: { chainId: Number(v) }, signature: undefined };
    }
    if (r === 0n || s === 0n) return yield* unreadable("The r or the s of the signature is zero");
    if (type !== "legacy") {
      if (v > 1n) return yield* unreadable(`yParity is ${v}, and not 0 or 1`);
      return { signature: { r, s, yParity: v === 0n ? 0 : 1 } };
    }
    const said = V.read(v);
    if (said === undefined) return yield* unreadable(`v is ${v}, which no signature has`);
    const chainId = said.chainId === undefined ? undefined : Number(said.chainId);
    return { chain: { chainId }, signature: { r, s, yParity: said.yParity } };
  });
};

/** What the bytes are, when they are not a list as long as their type has fields. */
const foundIn = (type: Type, list: Rlp.Item): string => {
  if (list instanceof Uint8Array) return "bytes";
  // a node is given a transaction with its blobs beside it: the first item is the transaction
  return type === "eip4844" && alone(list) !== undefined
    ? "the transaction with its blobs beside it, as a node takes it: Blob.detach takes them apart"
    : `a list of ${list.length}`;
};

/**
 * The transaction of a list that holds its blobs beside it, as a node takes it: the bytes that were
 * signed and hashed. `undefined` for any other list.
 */
export const alone = (list: Rlp.Item): Uint8Array | undefined => {
  const [transaction] = list instanceof Uint8Array ? [] : list;
  return transaction === undefined || transaction instanceof Uint8Array
    ? undefined
    : Rlp.encode(transaction, layouts.eip4844.envelope);
};

/** The transaction `bytes` are: `encode` of what this gives is `bytes` again. */
export const parse = (bytes: Uint8Array): Result.Result<Parsed, TransactionError> =>
  Result.gen(function* () {
    const type = yield* typeOf(bytes);
    const { envelope, fields } = layouts[type];
    const list = yield* Result.orElse(Rlp.decode(bytes.subarray(envelope.length)), ({ message }) =>
      unreadable(message),
    );
    const signed = fields.length + 3;
    if (list instanceof Uint8Array || (list.length !== fields.length && list.length !== signed)) {
      return yield* unreadable(
        `A transaction of type ${type} is a list of ${fields.length}, or of ${signed} with its signature. These are ${foundIn(type, list)}`,
      );
    }
    const read: Record<string, unknown> = { type };
    for (const [index, field] of fields.entries()) {
      read[field] = yield* readers[field](field, list[index]!);
    }
    const { chain, signature } = yield* endingOf(type, list.slice(fields.length));
    // every field of the type is there, each as its reader gives it
    const transaction = { ...read, ...chain } as unknown as Unsigned;
    const problem = problemOf(type, transaction);
    if (problem !== undefined) return yield* unreadable(problem);
    return { transaction, signature };
  });
