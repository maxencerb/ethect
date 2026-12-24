/** Who approved a transaction, among the owners a Safe has now. */
import { Effect } from "effect";
import type { SafeError } from "../internal/safeError.ts";
import type * as Transport from "../transport/service.ts";
import { isLegacy, type Standing } from "./account.ts";
import { bytesOf } from "./hash.ts";
import type * as Safe from "./Safe.ts";
import { valid } from "./signatures.ts";

/**
 * The signatures a transaction has that are of its owners: one of each, checked. The others are left
 * out, whoever put them there.
 */
export const confirmed = (
  transaction: Safe.Transaction,
  { owners, version }: Standing,
): Effect.Effect<
  ReadonlyArray<Safe.Confirmation>,
  SafeError | Transport.Error,
  Transport.Transport
> =>
  Effect.fromResult(bytesOf(transaction)).pipe(
    Effect.flatMap((bytes) =>
      valid(
        bytes,
        transaction.confirmations.filter(({ owner }) => owners.includes(owner)),
        isLegacy(version),
      ),
    ),
    Effect.map((signed) =>
      signed.filter(({ owner }, index) => signed.findIndex((one) => one.owner === owner) === index),
    ),
  );
