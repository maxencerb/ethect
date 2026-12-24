import { type Hash, Tx } from "@ethect/core";
import { Eth, type Receipt } from "@ethect/core/rpc";
import { Duration, Effect, Option, Schedule } from "effect";
import { Alerts } from "./Alerts.ts";
import { type FeePolicy, raise } from "./fees.ts";
import { costAtMost, type InFlight, sentWith, State } from "./State.ts";

export interface DeliveryPolicy extends FeePolicy {
  /** How long a transaction may wait for a block before it is sent again with more fees. */
  readonly patience: Duration.Input;
}

/** How a transaction ended. `receipt` is of the one that is in a block, whichever it was. */
export type Outcome =
  | { readonly _tag: "Mined"; readonly receipt: Receipt.Receipt }
  | {
      readonly _tag: "Reverted";
      readonly why: string;
      readonly receipt: Receipt.Receipt | undefined;
    }
  | { readonly _tag: "Lost"; readonly why: string };

const outage = Schedule.min([Schedule.exponential("500 millis"), Schedule.spaced("10 seconds")]);

/** The first of these that is in a block. */
const minedOf = (hashes: ReadonlyArray<Hash.Hash>) =>
  Effect.map(
    Effect.forEach(hashes, (hash) => Tx.receipt(hash)),
    (receipts) => receipts.flatMap(Option.toArray).at(0),
  );

/**
 * Follows a transaction until its nonce is used. One that waits for too long is replaced at the
 * same nonce: by itself with more fees, or by nothing when it would revert by now.
 */
export const follow = Effect.fn("follow")(function* (first: InFlight, policy: DeliveryPolicy) {
  const state = yield* State;
  const alerts = yield* Alerts;
  const me = first.pending.from;
  let entry = first;
  const hashes = hashesOf(first);

  /** Sends `entry` again with more fees. When that cannot be done, the wait goes on. */
  const replace = Effect.gen(function* () {
    const sent = sentWith(entry.pending);
    // A reorg or a node can take back a transaction that was sent before this one. Nobody uses
    // its nonce any more, and everything after it waits: an empty transaction takes its place.
    const next = yield* Eth.getTransactionCount(me, "pending");
    if (sent?.nonce !== undefined && sent.nonce > next) {
      const { maxFeePerGas, maxPriorityFeePerGas } = sent;
      yield* Tx.submit(
        { to: me },
        { fields: { nonce: next, gas: 21_000n, maxFeePerGas, maxPriorityFeePerGas } },
      );
      return yield* Effect.log(`Nonce ${next} was left unused: filled`);
    }
    const fees = sent && raise(sent, policy);
    if (sent === undefined || fees === undefined) {
      return yield* alerts.send(
        `stuck:${entry.borrower}`,
        `A transaction for ${entry.borrower} is stuck, and more fees are over the limit`,
      );
    }
    const isUseful = yield* Tx.simulate({ to: entry.to, data: entry.data }, { from: me }).pipe(
      Effect.as(true),
      Effect.catchTag("TxReverted", () => Effect.succeed(false)),
    );
    const call = isUseful ? { to: entry.to, data: entry.data } : { to: me, data: "0x" as const };
    const fields = { ...sent, ...fees, gas: isUseful ? sent.gas : 21_000n };
    if (!(yield* state.reserve(entry.borrower, costAtMost(fields)))) {
      return yield* alerts.send("budget", "A stuck transaction is left: the gas budget is spent");
    }
    const pending = yield* Tx.submit(call, { fields });
    entry = { ...entry, ...call, pending };
    hashes.push(...hashesOf(entry));
    yield* state.put(entry);
    yield* Effect.log(
      `${entry.borrower}: ${isUseful ? "sent again with more fees" : "no longer needed, cancelled"}`,
    );
  });

  while (true) {
    const outcome = yield* Tx.wait(entry.pending).pipe(
      Effect.map(([receipt]): Outcome => ({ _tag: "Mined", receipt: receipt! })),
      Effect.catchTags({
        TxReverted: (error) =>
          Effect.succeed<Outcome>({
            _tag: "Reverted",
            why: error.message,
            receipt: error.receipts[0],
          }),
        // Another transaction took the nonce: an earlier one of ours, most of the time.
        TxDropped: (error) =>
          Effect.map(minedOf(hashes), (receipt): Outcome => {
            if (receipt === undefined) return { _tag: "Lost", why: error.message };
            return receipt.status === "success"
              ? { _tag: "Mined", receipt }
              : { _tag: "Reverted", why: "It reverted", receipt };
          }),
      }),
      // A node that is down says nothing of the transaction: the wait starts again.
      Effect.tapError((error) => alerts.send("node", `The node fails: ${error.message}`)),
      Effect.retry(outage),
      Effect.timeoutOption(policy.patience),
    );
    if (Option.isSome(outcome)) return outcome.value;
    yield* replace.pipe(
      // Refused, because the first one was mined a moment ago or because the node is down.
      Effect.catch((error) =>
        Effect.logWarning(`${entry.borrower}: not replaced: ${error.message}`),
      ),
    );
  }
});

const hashesOf = ({ pending }: InFlight): Array<Hash.Hash> =>
  pending._tag === "Transactions" ? [...pending.hashes] : [];
