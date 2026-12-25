/** A Safe as the signer of a program, and its transactions by hand, as an application writes them. */
import {
  type Address,
  type Call,
  Erc20,
  type Err,
  type Hash,
  type Hex,
  Signer,
  Transport,
  Tx,
} from "@ethect/core";
import { base } from "@ethect/core/chains";
import { Safe, SafeQueue } from "@ethect/core/safe";
import { Effect, Layer, type Option, type Redacted, Stream } from "effect";
import type { KeyValueStore } from "effect/persistence";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { expectType, type Same } from "./assert.js";

declare const safe: Address.Address;
declare const token: Address.Address;
declare const friend: Address.Address;
declare const key: Redacted.Redacted<string>;
declare const pending: Tx.Pending;
declare const transaction: Safe.Transaction;

type Reads = Call.Reader | Transport.Transport;

// --- the signer: it takes the owner's place, and gives a program what any signer gives ---
expectType<
  Same<
    ReturnType<typeof Safe.signer>,
    Layer.Layer<
      Signer.Signer | Signer.Sender,
      never,
      Signer.Signer | Signer.Sender | SafeQueue.SafeQueue | Reads
    >
  >
>();
// an owner that sends nothing is enough to propose
expectType<
  Same<
    Layer.Services<ReturnType<typeof Safe.proposer>>,
    Signer.Signer | SafeQueue.SafeQueue | Reads
  >
>();
const Bot = Safe.signer(safe).pipe(
  Layer.provide(Signer.privateKey(key)),
  Layer.provideMerge(SafeQueue.hosted({ apiKey: key })),
  Layer.provideMerge(Transport.layer(base.pipe(Transport.http("https://base.example")))),
  Layer.provide(FetchHttpClient.layer),
);
expectType<Same<Extract<Layer.Success<typeof Bot>, Signer.Sender>, Signer.Sender>>();

// --- the queue ---
expectType<
  Same<
    ReturnType<typeof SafeQueue.hosted>,
    Layer.Layer<SafeQueue.SafeQueue, never, HttpClient.HttpClient>
  >
>();
expectType<
  Same<
    ReturnType<typeof SafeQueue.at>,
    Layer.Layer<SafeQueue.SafeQueue, never, HttpClient.HttpClient>
  >
>();
expectType<
  Same<
    typeof SafeQueue.stored,
    Layer.Layer<SafeQueue.SafeQueue, never, KeyValueStore.KeyValueStore>
  >
>();
expectType<Same<typeof SafeQueue.memory, Layer.Layer<SafeQueue.SafeQueue>>>();
// @ts-expect-error a key is a secret, and is given as one
SafeQueue.hosted({ apiKey: "a key" }).pipe(Layer.provide(FetchHttpClient.layer));
// @ts-expect-error the key of Safe{Wallet} goes to no other service
SafeQueue.at("https://queue.example.com", { apiKey: key }).pipe(
  Layer.provide(FetchHttpClient.layer),
);

// --- one step at a time, each with what it needs in its type ---
export const byHand = Effect.gen(function* () {
  const prepared = yield* Safe.prepare(safe, [Erc20(token).transfer(friend, 5n)], { note: "Rent" });
  const signed = yield* Safe.sign(prepared);
  return yield* Safe.propose(signed);
});
expectType<Same<Effect.Success<typeof byHand>, Safe.Proposed>>();
expectType<Same<Effect.Services<typeof byHand>, Signer.Signer | SafeQueue.SafeQueue | Reads>>();
expectType<Same<Effect.Services<ReturnType<typeof Safe.info>>, Reads>>();
expectType<Same<Effect.Services<ReturnType<typeof Safe.execute>>, Signer.Sender | Reads>>();
expectType<Same<Effect.Error<ReturnType<typeof Safe.hash>>, Safe.Error>>();
expectType<Same<ReturnType<typeof Safe.submitted>, Option.Option<Safe.Submitted>>>();
expectType<
  Same<
    Effect.Error<ReturnType<typeof Safe.waiting>>,
    Safe.Error | SafeQueue.Error | Transport.Error
  >
>();
// @ts-expect-error a transaction is no list of calls
Safe.prepare(safe, Erc20(token).transfer(friend, 5n));

// --- what it does, by the contracts a program knows ---
for (const call of Safe.describe(transaction, [Erc20(token)])) {
  // each of them has its line, and what is no call has to be told apart
  expectType<Same<typeof call.text, string>>();
  // @ts-expect-error a refund calls nothing
  void call.name;
  if (call._tag === "Refund") {
    expectType<Same<typeof call, Safe.Refund>>();
    continue;
  }
  if (call.name === "transfer") {
    expectType<Same<typeof call.args, readonly [to: Address.Address, value: bigint]>>();
  }
  // the functions of the Safe itself are known always
  if (call.name === "changeThreshold") {
    expectType<Same<typeof call.args, readonly [threshold: bigint]>>();
  }
  if (call.name === undefined) expectType<Same<typeof call.args, undefined>>();
  expectType<Same<typeof call.data, Hex.Hex>>();
  // @ts-expect-error a contract that was not given has no name here
  if (call.name === "deposit") continue;
}

// the tokens a program lists, for their amounts
expectType<
  Same<
    NonNullable<Parameters<typeof Safe.describe>[2]>["tokens"],
    ReadonlyArray<Safe.Token> | undefined
  >
>();

// --- where it stands: of what was submitted, or of the transaction ---
expectType<Same<Effect.Success<ReturnType<typeof Safe.status>>, Safe.Status | Safe.Missing>>();
export const both = [Safe.status(pending), Safe.status(transaction)];
export const last = Safe.changes(pending, { interval: "10 seconds" }).pipe(Stream.runLast);
expectType<Same<Effect.Success<typeof last>, Option.Option<Safe.Status | Safe.Missing>>>();
export const nonceOf = (sent: Safe.Submitted): number | undefined => sent.nonce;
// what an owner approves with a word of their own
export const words = [
  Safe.sign(transaction, { refund: true }),
  Safe.execute(transaction, { approve: true, refund: true }),
];

// --- a new Safe ---
export const created = (owners: ReadonlyArray<Address.Address>) =>
  Effect.gen(function* () {
    const setup = { owners, threshold: 2 };
    yield* Tx.send([yield* Safe.deploy(setup)]);
    return yield* Safe.predict(setup);
  });
expectType<Same<Effect.Success<ReturnType<typeof created>>, Address.Address>>();
// @ts-expect-error a version Safe{Wallet} makes no more
Safe.predict({ owners: [safe], threshold: 1, version: "1.3.0" });

// --- the contract, for what has no function of its own ---
export const owners = Effect.gen(function* () {
  const account = Safe.Contract(safe);
  yield* Tx.send([account.addOwnerWithThreshold(friend, 2n)]);
  return yield* account.getOwners();
});
expectType<Same<Effect.Success<typeof owners>, ReadonlyArray<Address.Address>>>();
declare const safeTxHash: Hash.Hash;
export const approve = Tx.send([Safe.Contract(safe).approveHash(safeTxHash)]);

// --- the failures have their Schemas ---
type Schemable = Parameters<typeof Err.schema>[0];
expectType<Same<Extract<Schemable, typeof Safe.Error>, typeof Safe.Error>>();
expectType<Same<Extract<Schemable, typeof SafeQueue.Error>, typeof SafeQueue.Error>>();
