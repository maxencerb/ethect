/**
 * A transaction of a Safe: made of calls, checked against its hash, written as text.
 */
import { Effect, Result } from "effect";
import * as Call from "../call/Call.ts";
import { ask } from "../internal/ask.ts";
import { chainId } from "../internal/chainId.ts";
import { SafeError } from "../internal/safeError.ts";
import * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import type * as Transport from "../transport/service.ts";
import { TxUnsupported } from "../tx/errors.ts";
import { type Reads, type Standing, standing } from "./account.ts";
import { callsOf, encode } from "./batch.ts";
import { multiSendCallOnly } from "./deployments.ts";
import { hash, type Hashed, type Of } from "./hash.ts";
import type * as Safe from "./Safe.ts";
import type { Entry } from "./SafeQueue.ts";

/** What is said of a transaction beside what is signed: never its hash, nor its calls. */
export type Said = Pick<Safe.Transaction, "since"> &
  Partial<
    Pick<Safe.Transaction, "confirmations" | "note" | "origin" | "proposedBy" | "proposedAt">
  >;

/** A transaction of these fields: its hash and what it does are read from them, and from nothing else. */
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

const mismatch = (message: string) => new SafeError({ reason: "Mismatch", message });

const isSame = (a: Safe.Action, b: Safe.Action | undefined) =>
  b !== undefined &&
  a.to === b.to &&
  a.value === b.value &&
  a.data === b.data &&
  a.operation === b.operation;

/**
 * The transaction, once what is said of it is what its fields say: its hash, and the calls a person
 * or a rule looked at. Nothing is signed, stored or run before.
 */
export const checked = (
  transaction: Safe.Transaction,
): Effect.Effect<Safe.Transaction, SafeError> => {
  // from the fields alone: nothing the transaction says of itself goes into what it is held to
  const read = of(transaction, { since: transaction.since });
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
  return Effect.succeed(transaction);
};

/** What a queue holds under a hash, once its fields are found to be those of that hash for this Safe. */
export const ofEntry = (
  { safe, chainId, safeTxHash }: Of & Pick<Entry, "safeTxHash">,
  { fields, ...entry }: Entry,
  since: bigint,
): Result.Result<Safe.Transaction, SafeError> => {
  const { confirmations, note, origin, proposedBy, proposedAt } = entry;
  const read = of(
    { safe, chainId, fields },
    {
      since,
      confirmations,
      ...(note !== undefined && { note }),
      ...(origin !== undefined && { origin }),
      ...(proposedBy !== undefined && { proposedBy }),
      ...(proposedAt !== undefined && { proposedAt }),
    },
  );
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

/** The fields nothing here sets: the Safe pays nobody back, and a call that fails takes no nonce. */
const plain = {
  safeTxGas: 0n,
  baseGas: 0n,
  gasPrice: 0n,
  gasToken: Address.zero,
  refundReceiver: Address.zero,
} as const;

/** The contract that runs several calls: the one of the Safe's version first, else any that is there. */
const batching = Effect.fnUntraced(function* (safe: Address.Address, version: string) {
  const own = Object.entries(multiSendCallOnly).find(([of]) => version.startsWith(of));
  const others = Object.values(multiSendCallOnly).flat();
  for (const address of new Set([...(own?.[1] ?? []), ...others])) {
    if ((yield* ask(getCode(address, "latest"))) !== "0x") return address;
  }
  return yield* new SafeError({
    reason: "NoMultiSend",
    message: `The chain of ${safe} has no MultiSendCallOnly of Safe, which runs several calls as one: prepare each call on its own`,
  });
});

/** A call as a Safe runs it. It creates no contract. */
const actionOf = ({ to, value, data }: Call.Encoded) =>
  to === undefined
    ? Effect.fail(
        new TxUnsupported({
          reason: "creation",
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
      reason: "Nonce",
      message: `The nonce ${nonce} of ${safe} is used: its next one is ${standing.nonce}`,
    });
  }
  const actions = yield* Effect.forEach(calls, actionOf);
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

/**
 * How many blocks before the one a Safe was read at its executions are looked for: another node
 * behind the same URL may be ahead of the one that answered.
 */
const MARGIN = 50n;

/** The block from which a transaction that a Safe has not run yet is looked for. */
export const sinceOf = ({ block }: Pick<Standing, "block">): bigint =>
  block > MARGIN ? block - MARGIN : 0n;

/** Calls as a transaction of a Safe, at a nonce or its next one. */
export const prepare = (
  safe: Address.Address,
  calls: ReadonlyArray<Call.Call<any, any, any>>,
  options: { readonly nonce?: number; readonly note?: string } = {},
): Effect.Effect<Safe.Transaction, unknown, Reads> =>
  Effect.flatMap(Effect.forEach(calls, Call.encode), (encoded) =>
    Effect.flatMap(standing(safe), (standing) =>
      make(safe, encoded, { standing, nonce: options.nonce ?? standing.nonce, note: options.note }),
    ),
  );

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
