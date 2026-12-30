/**
 * The bytes of a deposit transaction, read: `0x7e`, then the RLP list of its eight fields. No
 * account signs one, so there is no signature after them.
 */
import { Result } from "effect";
import * as Bytes from "../../crypto/bytes.ts";
import { TransactionError } from "../../crypto/errors.ts";
import * as Rlp from "../../crypto/Rlp.ts";
import {
  address,
  bytes,
  target,
  uint,
  uint64,
  unreadable,
  word,
} from "../../crypto/transaction/read.ts";
import { quoted } from "../../internal/quoted.ts";
import * as Hash from "../../primitives/Hash.ts";
import * as Hex from "../../primitives/Hex.ts";
import type { Transaction } from "./transactions.ts";

/** sourceHash, from, to, mint, value, gas, isSystemTx, input. */
const FIELDS = 8;

export const parse = (raw: Hex.Hex): Result.Result<Transaction, TransactionError> =>
  Result.gen(function* () {
    const all = Bytes.whole(raw);
    if (all === undefined) {
      return yield* unreadable(
        `Expected 0x-prefixed hex with two digits for each byte, got ${quoted(raw)}`,
      );
    }
    if (all[0] === undefined) return yield* unreadable("There are no bytes to read");
    if (all[0] !== 0x7e) {
      return yield* Result.fail(
        new TransactionError({
          reason: { _tag: "UnsupportedType" },
          message: `The bytes start with ${Hex.fromBytes(all.subarray(0, 1))}, and those of a deposit with 0x7e: Transaction.parse reads the types an account signs`,
        }),
      );
    }
    const list = yield* Result.orElse(Rlp.decode(all.subarray(1)), ({ message }) =>
      unreadable(message),
    );
    if (list instanceof Uint8Array || list.length !== FIELDS) {
      return yield* unreadable(
        `A deposit is a list of ${FIELDS}. These are ${list instanceof Uint8Array ? "bytes" : `a list of ${list.length}`}`,
      );
    }
    const sourceHash = yield* word("sourceHash", list[0]!);
    const from = yield* address("from", list[1]!);
    const to = yield* target("to", list[2]!);
    const mint = yield* uint("mint", list[3]!);
    const value = yield* uint("value", list[4]!);
    const gas = yield* uint64("gas", list[5]!);
    const isSystemTx = yield* uint("isSystemTx", list[6]!);
    if (isSystemTx > 1n) {
      return yield* unreadable(`isSystemTx is ${isSystemTx}, and not 0 or 1`);
    }
    return {
      type: "0x7e",
      hash: Hash.keccak256(all),
      sourceHash,
      from,
      ...(to && { to }),
      mint,
      value,
      gas,
      isSystemTx: isSystemTx === 1n,
      input: Hex.fromBytes(yield* bytes("input", list[7]!)),
      serialized: Hex.fromBytes(all),
    };
  });
