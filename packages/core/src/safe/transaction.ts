/**
 * A transaction of a Safe: made of calls, or of what a queue has of it, and checked against its
 * hash. `json.ts` writes it as text.
 */
import { Effect, Result } from "effect";
import * as Call from "../call/Call.ts";
import { chainId } from "../internal/chainId.ts";
import { SafeError } from "../internal/safeError.ts";
import { unwritable } from "../internal/unwritable.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import type * as Transport from "../transport/service.ts";
import { TxUnsupported, unsendable } from "../tx/errors.ts";
import { type Reads, type Standing, standing } from "./account.ts";
import { callsOf, encode, isBatch } from "./batch.ts";
import { isThere } from "./code.ts";
import { multiSendCallOnly } from "./deployments.ts";
import { hash, type Hashed, type Of } from "./hash.ts";
import type * as Safe from "./Safe.ts";
import type { Entry } from "./SafeQueue.ts";

/** What is said of a transaction beside what is signed: never its hash, nor its calls. */
export type Said = Pick<Safe.Transaction, "since"> &
  Partial<
    Pick<Safe.Transaction, "confirmations" | "note" | "origin" | "proposedBy" | "proposedAt">
  >;

/**
 * What is said beside what is signed, and nothing else that came with it. What is not said is left
 * out.
 */
const beside = ({ confirmations, note, origin, proposedAt, proposedBy }: Omit<Said, "since">) => ({
  confirmations: (confirmations ?? []).map((confirmation) => ({ ...confirmation })),
  ...(note !== undefined && { note }),
  ...(origin !== undefined && { origin }),
  ...(proposedBy !== undefined && { proposedBy }),
  ...(proposedAt !== undefined && { proposedAt }),
});

/**
 * A transaction of these fields: its hash and what it does are read from them, and from nothing
 * else.
 */
export const of = (
  { safe, chainId, fields: given }: Hashed,
  said: Said,
): Result.Result<Safe.Transaction, SafeError> => {
  const fields = { ...given, data: given.data.toLowerCase() as Hex.Hex };
  return Result.map(hash({ safe, chainId, fields }), (safeTxHash) => ({
    confirmations: [],
    ...said,
    safe,
    chainId,
    safeTxHash,
    fields,
    calls: callsOf(safe, fields),
  }));
};

const mismatch = (message: string) => new SafeError({ reason: { _tag: "Mismatch" }, message });

const isSame = (a: Safe.Action, b: Safe.Action | undefined) =>
  b !== undefined &&
  a.to === b.to &&
  a.value === b.value &&
  a.data === b.data &&
  a.operation === b.operation;

/**
 * A copy of the transaction, once what is said of it is what its fields say: its hash, and the
 * calls a person or a rule looked at. Nothing is signed, stored or run before, and what is signed
 * is the copy: whoever holds the one that was given may still change it.
 */
export const checked = (
  transaction: Safe.Transaction,
): Effect.Effect<Safe.Transaction, SafeError> => {
  // from the fields alone: nothing the transaction says of itself goes into what it is held to
  const read = of(transaction, { since: transaction.since, ...beside(transaction) });
  if (Result.isFailure(read)) return Effect.fail(read.failure);
  const { safeTxHash, calls } = read.success;
  if (safeTxHash !== transaction.safeTxHash) {
    return Effect.fail(
      mismatch(
        `The hash of this transaction is ${safeTxHash}, and it was given as ${transaction.safeTxHash}: whoever gave it says another transaction than the one it holds`,
      ),
    );
  }
  if (
    calls.length !== transaction.calls.length ||
    !calls.every((call, index) => isSame(call, transaction.calls[index]))
  ) {
    return Effect.fail(mismatch(`The calls of ${safeTxHash} are not those its fields hold`));
  }
  return Effect.succeed(read.success);
};

/**
 * What a queue holds under a hash, once its fields are found to be those of that hash for this
 * Safe.
 */
export const ofEntry = (
  { safe, chainId, safeTxHash }: Of & Pick<Entry, "safeTxHash">,
  { fields, ...entry }: Entry,
  since: Safe.Transaction["since"],
): Result.Result<Safe.Transaction, SafeError> => {
  const read = of({ safe, chainId, fields }, { since, ...beside(entry) });
  return Result.flatMap(read, (transaction) =>
    transaction.safeTxHash === safeTxHash
      ? Result.succeed(transaction)
      : Result.fail(
          mismatch(
            `The queue gave another transaction than ${safeTxHash}: the one it holds is ${transaction.safeTxHash} for ${safe} on chain ${chainId}`,
          ),
        ),
  );
};

/**
 * The fields nothing here sets: the Safe pays nobody back, and a call that fails takes no nonce.
 */
const plain = {
  safeTxGas: 0n,
  baseGas: 0n,
  gasPrice: 0n,
  gasToken: Address.zero,
  refundReceiver: Address.zero,
} as const;

/**
 * The contract that runs several calls: the one of the Safe's version first, else any that is
 * there.
 */
const batching = Effect.fnUntraced(function* (safe: Address.Address, version: string) {
  const own = Object.entries(multiSendCallOnly).find(([of]) => version.startsWith(of));
  const others = Object.values(multiSendCallOnly).flat();
  for (const address of new Set([...(own?.[1] ?? []), ...others])) {
    if (yield* isThere(address)) return address;
  }
  return yield* new SafeError({
    reason: { _tag: "NoMultiSend" },
    message: `The chain of ${safe} has no MultiSendCallOnly of Safe, which runs several calls as one: prepare each call on its own`,
  });
});

/**
 * Fails when a transaction runs its calls with a contract the chain does not have: it would
 * succeed, use its nonce, and do nothing.
 */
export const canRun = ({
  safeTxHash,
  fields,
}: Safe.Transaction): Effect.Effect<void, SafeError | Transport.Error, Transport.Transport> =>
  isBatch(fields)
    ? Effect.flatMap(isThere(fields.to), (is) =>
        is
          ? Effect.void
          : Effect.fail(
              new SafeError({
                reason: { _tag: "NoMultiSend" },
                message: `The transaction ${safeTxHash} would do nothing: its calls are run by ${fields.to}, and there is no contract there on this chain. Prepare it again`,
              }),
            ),
      )
    : Effect.void;

/** A call as a Safe runs it. It creates no contract. */
const actionOf = ({ to, value, data }: Call.Encoded) =>
  to === undefined
    ? Effect.fail(
        new TxUnsupported({
          reason: { _tag: "Creation" },
          message: "A Safe creates no contract: deploy through a factory contract",
        }),
      )
    : Effect.succeed({ to, value, data, operation: "call" } as const);

/** The transaction that runs these calls. None at all is an empty call of the Safe to itself. */
export const make: (
  safe: Address.Address,
  calls: ReadonlyArray<Call.Encoded>,
  said: { readonly standing: Standing; readonly nonce: number; readonly note?: string | undefined },
) => Effect.Effect<
  Safe.Transaction,
  SafeError | TxUnsupported | Transport.Error,
  Transport.Transport
> = Effect.fnUntraced(function* (safe, calls, { standing, nonce, note }) {
  if (nonce < standing.nonce) {
    return yield* new SafeError({
      reason: { _tag: "Nonce" },
      message: `The nonce ${nonce} of ${safe} is used: its next one is ${standing.nonce}`,
    });
  }
  const actions = yield* Effect.forEach(calls, actionOf);
  // the hash of one call refuses what is no value of its field. A batch is bytes by then
  for (const [index, call] of calls.entries()) {
    const why = unwritable(call);
    if (why !== undefined) {
      return yield* new SafeError({
        reason: { _tag: "Unreadable" },
        message: `This is no transaction of a Safe: calls[${index}] ${why}`,
      });
    }
  }
  const [first = { to: safe, value: 0n, data: "0x", operation: "call" }, ...more] = actions;
  const one: Safe.Action =
    more.length === 0
      ? first
      : {
          to: yield* batching(safe, standing.version),
          value: 0n,
          data: encode(actions),
          operation: "delegatecall",
        };
  return yield* Effect.fromResult(
    of(
      { safe, chainId: yield* chainId, fields: { ...one, ...plain, nonce } },
      { since: sinceOf(standing), ...(note !== undefined && { note }) },
    ),
  );
});

/** What is said of a transaction whose nonce the Safe has used: it can never run, or it did. */
export const used = ({ safe, fields: { nonce } }: Safe.Transaction): SafeError =>
  new SafeError({
    reason: { _tag: "Nonce" },
    message: `The nonce ${nonce} of ${safe} is used: this transaction was executed, or another took its place`,
  });

/** Where the executions of a Safe are counted from, for a transaction it has not run yet. */
export const sinceOf = ({ block, nonce }: Standing): Safe.Transaction["since"] => ({
  block,
  nonce,
});

/**
 * A transaction that a Safe has not run yet, where a text said that it was made later than now:
 * executions before that block would not be seen.
 */
export const sinceNow = (transaction: Safe.Transaction, now: Standing): Safe.Transaction =>
  transaction.fields.nonce >= now.nonce && transaction.since.block > now.block
    ? { ...transaction, since: sinceOf(now) }
    : transaction;

/** Calls as a transaction of a Safe, at a nonce or its next one. */
export const prepare = (
  safe: Address.Address,
  calls: ReadonlyArray<Call.Call<any, any, any>>,
  options: { readonly nonce?: number; readonly note?: string } = {},
): Effect.Effect<Safe.Transaction, unknown, Reads> => {
  const refused = unsendable(calls);
  if (refused !== undefined) return Effect.fail(refused);
  return Effect.flatMap(Effect.forEach(calls, Call.encode), (encoded) =>
    Effect.flatMap(standing(safe), (standing) =>
      make(safe, encoded, { standing, nonce: options.nonce ?? standing.nonce, note: options.note }),
    ),
  );
};

/** An empty call of the Safe to itself with the nonce of a transaction. */
export const rejection = (
  transaction: Safe.Transaction,
): Effect.Effect<Safe.Transaction, SafeError> =>
  Effect.fromResult(
    of(
      {
        safe: transaction.safe,
        chainId: transaction.chainId,
        fields: {
          to: transaction.safe,
          value: 0n,
          data: "0x",
          operation: "call",
          ...plain,
          nonce: transaction.fields.nonce,
        },
      },
      { since: transaction.since },
    ),
  );
