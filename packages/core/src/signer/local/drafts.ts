/**
 * What a transaction is before its nonce is taken and its account signs, and why there is none. A
 * send makes its transactions of it, and `Tx.estimate` prices the same ones: what one refuses, the
 * other does, in the same words.
 */
import { Effect } from "effect";
import type * as Call from "../../call/Call.ts";
import * as Encode from "../../crypto/transaction/encode.ts";
import { blobbed, set, uncreatable } from "../../internal/fields.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Sender } from "../service.ts";
import type { Unsigned } from "./account.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import { failed } from "./signs.ts";

/** A transaction with every field decided but its nonce, which is taken last. */
export type Prepared = Omit<Unsigned, "nonce"> & Pick<Tx.Fields, "nonce" | "sidecar">;

const unsendable = (message: string) => new TxUnsupported({ reason: "signing", message });

/**
 * The fields a transaction is sent with, unless they are of one that is not sent from here. Only
 * what `Tx.Fields` names is taken: the call is the one that was given.
 */
export const sendable = (
  fields: Tx.Fields,
  request: Pick<Parameters<Sender["Service"]["submit"]>[0], "delegate" | "fields">,
): Effect.Effect<Tx.Fields, TxUnsupported> => {
  const { sidecar } = fields;
  if (sidecar !== undefined) return Effect.fromResult(sidecar.prepare(set(fields), request));
  return blobbed(fields)
    ? Effect.fail(unsendable("The blobs are not there: set `sidecar`, which Blob.sidecar makes"))
    : Effect.succeed(set(fields));
};

/** A transaction as it would be signed, for whether it can be: its bytes are not kept. */
const signable = (transaction: Unsigned) => {
  const refused = uncreatable(transaction, transaction);
  if (refused !== undefined) return Effect.fail(refused);
  return Effect.mapError(Effect.fromResult(Encode.encode(transaction)), ({ reason, message }) =>
    reason === "UnsupportedType" ? unsendable(message) : failed("Unknown", message),
  );
};

/** Every transaction with all but its nonce, from the fees and the gas of each. */
export const assemble = (
  chainId: number,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Tx.Fields>,
  fees: ReadonlyArray<Tx.Fields>,
  gas: ReadonlyArray<bigint | undefined>,
): ReadonlyArray<Prepared> =>
  calls.map((call, index) => ({
    ...call,
    ...fields[index],
    ...fees[index],
    chainId,
    gas: gas[index] ?? 0n,
  }));

/** The fees of one transaction, with what its blobs may cost when it carries some. */
export const feesOf = (fields: Tx.Fields, market: Fees.Market) => {
  const fees = Fees.of(fields, market);
  return fields.sidecar?.priced(fees, fields, market !== Fees.nothing) ?? fees;
};

/**
 * What is impossible is found before the node is asked anything: a type that
 * is not sent from here, a deployment that carries authorizations, a tip
 * above its cap, several calls on a chain that measures none together. Each
 * transaction is tried with nothing for what is still to be asked. A chain that
 * is not known decides none of it.
 */
export const possible = Effect.fnUntraced(function* (
  chainId: number | undefined,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Tx.Fields>,
) {
  yield* Gas.measurable(chainId, fields);
  const fees = yield* Effect.forEach(fields, (fields) => feesOf(fields, Fees.nothing));
  const gas = fields.map(({ gas }) => gas);
  // encoded and not hashed: whether it can be is all that is asked here
  yield* Effect.forEach(assemble(chainId ?? 1, calls, fields, fees, gas), (draft) =>
    signable({ ...draft, nonce: draft.nonce ?? 0 }),
  );
});
