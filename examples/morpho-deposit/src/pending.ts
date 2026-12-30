import { Data, Effect, Option, Schedule, Schema } from "effect";
import { Address, type Call, Tx } from "@ethect/core";
import type { Receipt } from "@ethect/core/rpc";
import { errors } from "./contracts.ts";

/** One transaction that an account was asked to sign, in the words the page shows. */
const Attempt = Schema.Struct({
  id: Schema.String,
  account: Address.schema,
  doing: Schema.String,
  done: Schema.String,
  /** What the wallet answered. Without it, nobody knows whether something was sent. */
  pending: Schema.optionalKey(Tx.Pending),
});
export type Attempt = typeof Attempt.Type;

const Text = Schema.fromJsonString(Schema.toCodecJson(Attempt));

// One entry for each attempt: two tabs do not write over each other. With the name of the app, since
// others may be served at the same address.
const PREFIX = "morpho-deposit:";
export const isAttempt = (key: string | null) => key?.startsWith(PREFIX) ?? false;

/** The browser has no room left, or lets the page keep nothing. */
export class NotKept extends Data.TaggedError("NotKept") {}

/** Kept from before the wallet is asked until the outcome is known, for a reload and other tabs. */
export const keep = (attempt: Attempt) =>
  Effect.try({
    try: () => localStorage.setItem(PREFIX + attempt.id, Schema.encodeSync(Text)(attempt)),
    catch: () => new NotKept(),
  });

export const forget = ({ id }: Attempt) => localStorage.removeItem(PREFIX + id);

/**
 * What is left of what an account was asked. A text that cannot be read, such as one of a later
 * version of the page, does not say whose it is: every account is told of it.
 */
export const attemptsOf = (account: Address.Address) =>
  Object.keys(localStorage)
    .filter(isAttempt)
    .map((key) =>
      Option.getOrElse(
        Schema.decodeUnknownOption(Text)(localStorage.getItem(key)),
        (): Attempt => ({
          id: key.slice(PREFIX.length),
          account,
          doing: "A transaction is kept here that this page cannot read",
          done: "",
        }),
      ),
    )
    .filter((attempt) => attempt.account === account);

/** What an action says as it goes. `sending`: the wallet is asked. `pending`: it answered. */
export type Progress =
  | { readonly status: "checking" }
  | { readonly status: "sending"; readonly doing: string; readonly done: string }
  | { readonly status: "pending"; readonly doing: string; readonly pending: Tx.Pending };
export type Tell = (progress: Progress) => Effect.Effect<void, NotKept>;

/**
 * Waits for the outcome: in a block, reverted, or dropped. After any other failure it asks again,
 * but for a transaction that is lost: asking again changes nothing.
 */
export const settle = (pending: Tx.Pending) =>
  Tx.wait(pending, { errors }).pipe(
    Effect.retry({
      while: (error) => !Tx.isOutcome(error) && error._tag !== "TxLost",
      schedule: Schedule.spaced("3 seconds"),
    }),
  );

/** A call the user has to sign, and what the page says of it. */
export interface Step<E> {
  readonly call: Call.Call<unknown, E>;
  readonly doing: string;
  readonly done: string;
}

/**
 * Signs the steps, each after the block of the one before, and gives the receipts of the last. A
 * wallet that batches is asked once: all of them go as one transaction.
 */
export const sign = <E>(steps: ReadonlyArray<Step<E>>, from: Address.Address, tell: Tell) => {
  const calls = steps.map(({ call }) => call);
  const send = (calls: ReadonlyArray<Call.Call<unknown, E>>, { doing, done }: Step<E>) =>
    Effect.gen(function* () {
      yield* tell({ status: "sending", doing, done });
      const pending = yield* Tx.submit(calls, { from });
      yield* tell({ status: "pending", doing, pending });
      const receipts = yield* settle(pending);
      yield* tell({ status: "checking" });
      return receipts;
    });
  const oneByOne = Effect.gen(function* () {
    let receipts: ReadonlyArray<Receipt.Receipt> = [];
    for (const step of steps) receipts = yield* send([step.call], step);
    return receipts;
  });
  // What would fail fails here, before the user signs anything.
  return Tx.simulate(calls, { from }).pipe(
    Effect.andThen(send(calls, steps.at(-1)!)),
    // The wallet runs one call at a time, or its user declined the upgrade of their account.
    Effect.catchTag("TxUnsupported", () => oneByOne),
  );
};
