/**
 * What a transaction is before its nonce is taken and its account signs, and why there is none. A
 * send makes its transactions of it, and `Tx.estimate` prices the same ones: fields that do not go
 * together are refused by both, in the same words.
 */
import { Effect, type Result } from "effect";
import type * as Call from "../../call/Call.ts";
import type { TransactionError } from "../../crypto/errors.ts";
import { blobbed, set, uncreatable } from "../../internal/fields.ts";
import type { Marks } from "../../internal/mark.ts";
import { TxUnsupported } from "../../tx/errors.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Sender } from "../service.ts";
import type { Unsigned } from "./account.ts";
import * as Fees from "./fees.ts";
import * as Gas from "./gas.ts";
import { failed } from "./signs.ts";

/** A transaction with every field decided but its nonce, which is taken last. */
export type Prepared = Omit<Unsigned, "nonce"> & Pick<Tx.Fields, "nonce" | "sidecar">;

const unsendable = (message: string) => new TxUnsupported({ reason: { _tag: "Signing" }, message });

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

/** How a transaction is tried: what it gives is not kept, and what it fails with says why not. */
type Trial = (transaction: Unsigned) => Result.Result<unknown, TransactionError>;

/** A transaction as it would be signed, for whether it can be. */
const signable = (transaction: Unsigned, trial: Trial) => {
  const refused = uncreatable(transaction, transaction);
  if (refused !== undefined) return Effect.fail(refused);
  return Effect.mapError(Effect.fromResult(trial(transaction)), ({ reason, message }) =>
    reason._tag === "UnsupportedType" ? unsendable(message) : failed({ _tag: "Unknown" }, message),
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
export const feesOf = (
  fields: Tx.Fields,
  market: Fees.Market,
  maxGasPrice: bigint | undefined,
  mark?: Marks,
) => {
  const fees = Effect.flatMap(Fees.of(fields, market), (picked) =>
    Fees.within(picked, fields, market.base, maxGasPrice, mark),
  );
  return fields.sidecar?.priced(fees, fields, market !== Fees.nothing) ?? fees;
};

/**
 * What is impossible is found before the node is asked anything: a type that
 * is not sent from here, a deployment that carries authorizations, a tip
 * above its cap, what was set and is above `maxGasPrice` or `maxFee`, several calls on a chain that
 * measures none together. Each transaction is tried with nothing for what is still to be asked. A
 * chain that is not known decides none of it.
 *
 * | `trial`           | Who gives it | It refuses                                       |
 * | ----------------- | ------------ | ------------------------------------------------ |
 * | `Encode.encode`   | a signer     | a number its field cannot hold too, `gas: -1n`:  |
 * |                   |              | it is found before the nonce is taken            |
 * | `Layouts.typeOf`  | an estimate  | fields that do not go together. It lets such a   |
 * |                   |              | number pass, and ships none of the encoder       |
 */
export const possible = Effect.fnUntraced(function* (
  chainId: number | undefined,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Tx.Fields>,
  { maxGasPrice, maxFee }: Tx.Maxima,
  trial: Trial,
) {
  yield* Gas.measurable(chainId, fields);
  const fees = yield* Effect.forEach(fields, (fields) => feesOf(fields, Fees.nothing, maxGasPrice));
  const gas = fields.map(({ gas }) => gas);
  const drafts = assemble(chainId ?? 1, calls, fields, fees, gas);
  yield* Effect.forEach(drafts, (draft) => signable({ ...draft, nonce: draft.nonce ?? 0 }, trial));
  yield* Fees.fitted(drafts, fields, Fees.nothing.base, maxFee);
});
