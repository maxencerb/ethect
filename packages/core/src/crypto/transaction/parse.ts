/** Bytes to the transaction they are, and to its signature when they hold one. */
import { Result } from "effect";
import * as Hex from "../../primitives/Hex.ts";
import type { TransactionError } from "../errors.ts";
import * as Rlp from "../Rlp.ts";
import type { Signature } from "../Signature.ts";
import type { Parsed, Unsigned } from "../Transaction.ts";
import { layouts, problemOf, type Type, unsupported } from "./layouts.ts";
import { readers, uint, unreadable } from "./read.ts";
import * as V from "./v.ts";

/** The type bytes are of, from the first of them (EIP-2718). */
const typeOf = (bytes: Uint8Array): Result.Result<Type, TransactionError> => {
  const [first] = bytes;
  if (first === undefined) return unreadable("There are no bytes to read");
  if (first >= 0xc0) return Result.succeed("legacy");
  const name = Hex.fromBytes(bytes.subarray(0, 1));
  if (first >= 0x80) return unreadable(`${name} starts neither a type nor a list`);
  const type = (Object.keys(layouts) as Array<Type>).find(
    (type) => layouts[type].envelope[0] === first,
  );
  return type === undefined ? unsupported(name, "read") : Result.succeed(type);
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
    if (type !== "legacy") {
      if (v > 1n) return yield* unreadable(`yParity is ${v}, and not 0 or 1`);
      return { signature: { r, s, yParity: v === 0n ? 0 : 1 } };
    }
    // what is signed for a chain ends with it and two zeros (EIP-155)
    if (r === 0n && s === 0n) return { chain: { chainId: Number(v) }, signature: undefined };
    const said = V.read(v);
    if (said === undefined) return yield* unreadable(`v is ${v}, which no signature has`);
    const chainId = said.chainId === undefined ? undefined : Number(said.chainId);
    return { chain: { chainId }, signature: { r, s, yParity: said.yParity } };
  });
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
      const found = list instanceof Uint8Array ? "bytes" : `a list of ${list.length}`;
      return yield* unreadable(
        `A transaction of type ${type} is a list of ${fields.length}, or of ${signed} with its signature. These are ${found}`,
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
