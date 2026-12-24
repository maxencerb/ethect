import { Console, Data, Effect, Option, Schedule } from "effect";
import { Call, Delegation, Erc20, Ev, Transaction, Tx } from "@ethect/core";
import { Eth, type Receipt } from "@ethect/core/rpc";
import type { Row } from "./file.ts";
import { callOf } from "./payments.ts";
import { BATCH, type Plan } from "./plan.ts";
import { NotSaved, type Record, rowsOf, write } from "./record.ts";

/** The payroll did not go through. The message says what to do about it. */
export class NotPaid extends Data.TaggedError("NotPaid")<{ readonly message: string }> {}

/**
 * Signs all the payments as one transaction, writes it down, and hands it to the node. In that order:
 * what left can always be found again.
 */
export const pay = Effect.fnUntraced(function* (
  file: string,
  rows: ReadonlyArray<Row>,
  { payer, payments, price }: Plan,
) {
  let saved: Record | undefined;
  const save = Effect.fnUntraced(function* (raw: Record["raw"]) {
    if (saved?.raw === raw) return; // sent again, as no answer came
    const { transaction, signature } = yield* Transaction.parse(raw);
    const record: Record = {
      rows: rowsOf(rows),
      chainId: transaction.chainId!,
      from: payer,
      payments,
      nonce: transaction.nonce!,
      hash: yield* Transaction.hash(transaction, signature!),
      raw,
    };
    // A second transaction for the same payroll finds the file there, and does not leave.
    yield* write(file, record, { isNew: true });
    saved = record;
  });

  // Until a batch can be signed without being sent: the only place between the two is the broadcast.
  yield* Tx.submit(payments.map(callOf), { fields: price!.fields[0]! }).pipe(
    Tx.batch("atomic"),
    Effect.provideService(Tx.Broadcast, {
      // It can only fail as a node does. A full disk is something else: it dies, and is caught below.
      send: (raw) => Effect.andThen(Effect.orDie(save(raw)), Eth.sendRawTransaction(raw)),
    }),
    Effect.catchDefect((defect) =>
      defect instanceof NotSaved ? Effect.fail(defect) : Effect.die(defect),
    ),
    // Once it is on the disk, `finish` finds out what became of it, whatever went wrong here.
    Effect.catchIf(
      (error) => saved !== undefined && !(error instanceof NotSaved),
      () => Effect.void,
    ),
  );
  return saved!;
});

/** The lines the chain has no trace of, by number. A token can say yes and move nothing. */
const doubtsOf = Effect.fnUntraced(function* (
  { payments, from }: Record,
  { logs, blockNumber }: Receipt.Receipt,
) {
  // Ether leaves no log. But without its code, the account runs nothing of a batch, and succeeds.
  const code = yield* Delegation.of(from).pipe(Call.block(blockNumber));
  const ran = payments.length === 1 || Option.getOrUndefined(code) === BATCH.address;
  const transfers = [...Ev.decode(Erc20.Transfer, logs)];
  return payments
    .filter(({ token, to, units }) => {
      if (token === undefined) return !ran;
      const index = transfers.findIndex(
        (moved) =>
          moved.log.address === token &&
          moved.from === from &&
          moved.to === to &&
          moved.value === units,
      );
      if (index >= 0) transfers.splice(index, 1); // two lines can pay the same twice
      return index < 0;
    })
    .map(({ line }) => line);
});

/** Sends what was signed again, unless the chain has it, and waits for its block. It never signs. */
const settle = Effect.fnUntraced(function* (
  file: string,
  { raw, hash, nonce, from, chainId }: Record,
) {
  const receipt = yield* Tx.receipt(hash);
  if (Option.isSome(receipt)) return receipt.value;

  const refused = yield* Eth.sendRawTransaction(raw).pipe(
    Effect.as(undefined),
    Effect.catchTag("RpcError", (error) => Effect.succeed(error)),
  );
  if (refused !== undefined) {
    // Most often it is there already, or was mined a moment ago. Then the wait says how it ended.
    const known = yield* Eth.getTransactionByHash(hash);
    if (known === null && (yield* Eth.getTransactionCount(from, "latest")) <= nonce) {
      return yield* new NotPaid({
        message: `The node refuses the transaction: ${refused.message}. Nothing was paid. Run the same command to send it again. If it is always refused, look up ${hash} in an explorer: when it is in no block, delete ${file} and start again`,
      });
    }
  }
  yield* Console.log(
    `Sent as ${hash}\nWaiting for its block. You can stop: the same command goes on.`,
  );
  const mined = Tx.wait({
    _tag: "Transactions",
    hashes: [hash],
    nonces: [nonce],
    from,
    chainId,
  });
  // A node can forget what waits. The same bytes again do no harm.
  const again = Eth.sendRawTransaction(raw).pipe(
    Effect.ignore,
    Effect.delay("15 seconds"),
    Effect.forever,
  );
  return (yield* Effect.raceFirst(mined, again))[0]!;
});

/** Follows a signed payroll to its end, whoever started it, and writes what became of it. */
export const finish = Effect.fnUntraced(function* (file: string, record: Record) {
  const over = (why: string) =>
    new NotPaid({
      message: `${why}. So this payroll paid nobody. Look at the account in an explorer. To start again, wait until that block is final, about 15 minutes, and delete ${file}`,
    });
  const receipt = yield* settle(file, record).pipe(
    Effect.tapErrorTag("TransportError", ({ message }) => Console.log(`${message}. Trying again…`)),
    Effect.retry({
      while: ({ _tag }) => _tag === "TransportError",
      schedule: Schedule.spaced("3 seconds"),
      times: 40,
    }),
    Effect.catchTags({
      TxReverted: ({ message }) => over(message),
      TxDropped: ({ message }) => over(message),
      // Its nonce is used, or the node does not keep it. Neither proves that it is in no block.
      TxLost: () =>
        new NotPaid({
          message: `The node no longer has ${record.hash}: it is behind, or another transaction took its place. Run the same command a little later. If it says the same after 15 minutes, look up the hash in an explorer: when it is in no block, this payroll paid nobody, and you can delete ${file} and start again`,
        }),
      TransportError: ({ message }) =>
        new NotPaid({
          message: `${message}. The payment is signed, and may be in a block already. Run the same command when the node is back: it pays once`,
        }),
    }),
  );

  const { blockNumber, blockHash, gasUsed, effectiveGasPrice = 0n } = receipt;
  // It was looked at before. A node forgets the state of old blocks, so once is enough.
  if (record.paid?.blockHash === blockHash) return { ...record, paid: record.paid };
  const paid = {
    block: blockNumber,
    blockHash,
    gas: gasUsed * effectiveGasPrice,
    doubts: yield* doubtsOf(record, receipt),
  };
  yield* write(file, { ...record, paid }, { isNew: false });
  return { ...record, paid };
});
