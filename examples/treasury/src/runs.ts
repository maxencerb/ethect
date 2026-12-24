import { Effect, Option, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { Address, Hash, Hex, Signer, Tx } from "@ethect/core";
import { chain } from "./ethect.ts";
import { callsWithNotes, type Payment, paymentsOf } from "./payments.ts";

/**
 * A list of payments that the Safe was asked for: one transaction in its queue.
 *
 * The queue is kept by Safe's service, where Safe{Wallet} puts each transaction as an owner signs it.
 * Every owner reads the same one, so this page keeps nothing of its own.
 */
export interface Run {
  /** What `Tx.submit` gives for it. Its `id` is the hash the owners sign. */
  readonly pending: Tx.Handle;
  readonly payments: ReadonlyArray<Payment>;
  readonly askedAt: Date;
  /** What the owners executed in its place. */
  readonly instead?: { readonly hash: Hash.Hash; readonly isRefusal: boolean };
}

// Until the library reads the queue of a Safe: what this page needs of an answer of the service.
const SERVICE = import.meta.env.VITE_SAFE_SERVICE ?? "https://api.safe.global/tx-service/eth";

const Data = Schema.NullOr(Hex.schema);
const SafeCall = { to: Address.wireSchema, value: Schema.BigIntFromString, data: Data };
const Batch = Schema.Struct({
  method: Schema.Literal("multiSend"),
  parameters: Schema.Tuple([
    Schema.Struct({ valueDecoded: Schema.Array(Schema.Struct(SafeCall)) }),
  ]),
});
const Transaction = Schema.Struct({
  ...SafeCall,
  safeTxHash: Hash.schema,
  nonce: Schema.Number,
  submissionDate: Schema.String,
  transactionHash: Schema.NullOr(Hash.schema),
  /** The app that asked for it, as JSON. */
  origin: Schema.NullOr(Schema.String),
  dataDecoded: Schema.Unknown,
});
const Answer = Schema.Struct({ results: Schema.Array(Transaction) });
const Origin = Schema.fromJsonString(Schema.Struct({ url: Schema.String }));

/** Whether this app asked for a transaction. */
const isOurs = ({ origin }: typeof Transaction.Type) =>
  Option.match(Schema.decodeUnknownOption(Origin)(origin), {
    onNone: () => false,
    onSome: ({ url }) => URL.canParse(url) && new URL(url).origin === location.origin,
  });

/** What this app asked a Safe for, among its last hundred transactions. The last one first. */
export const runsOf = Effect.fnUntraced(function* (safe: Address.Address) {
  const url = `${SERVICE}/api/v1/safes/${Address.checksum(safe)}/multisig-transactions/?limit=100`;
  const { results } = yield* HttpClient.get(url).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(Answer)),
    Effect.timeout("15 seconds"),
    // The service is told nothing of the traces of this page.
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  );
  const runs = yield* Effect.forEach(results.filter(isOurs), (transaction) => {
    const batch = Schema.decodeUnknownOption(Batch)(transaction.dataDecoded);
    const calls = Option.isSome(batch) ? batch.value.parameters[0].valueDecoded : [transaction];
    const other = results.find(
      ({ nonce, safeTxHash, transactionHash }) =>
        nonce === transaction.nonce &&
        safeTxHash !== transaction.safeTxHash &&
        transactionHash !== null,
    );
    return paymentsOf(calls.map((call) => ({ ...call, data: call.data ?? "0x" }))).pipe(
      Effect.map((payments): Run => ({
        pending: {
          _tag: "Handle",
          kind: "eip5792",
          id: transaction.safeTxHash,
          from: safe,
          chainId: chain.id,
        },
        payments,
        askedAt: new Date(transaction.submissionDate),
        ...(other?.transactionHash && {
          instead: {
            hash: other.transactionHash,
            // To refuse, the owners have the Safe send nothing to itself.
            isRefusal: other.to === safe && other.value === 0n && (other.data ?? "0x") === "0x",
          },
        }),
      })),
      Effect.option, // this app asked for something else once
    );
  });
  return runs.flatMap(Option.toArray);
});

/**
 * Asks the Safe for one transaction that makes every payment. The owner signs it, or refuses. What
 * would fail fails before, and `onAsking` is run once the window of Safe opens.
 */
export const propose = (payments: ReadonlyArray<Payment>, onAsking: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const from = yield* Signer.address;
    const calls = callsWithNotes(payments);
    yield* Tx.simulate(calls, { from });
    yield* onAsking;
    const pending = yield* Tx.submit(calls, { from });
    // What a Safe gives, always: no transaction exists before the last owner has signed.
    if (pending._tag !== "Handle") return yield* Effect.die(pending);
    return pending;
  });
