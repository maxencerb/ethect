import { Data, Effect, FileSystem, Path, Schema } from "effect";
import { Address, Hash, Hex } from "@ethect/core";
import type { Row } from "./file.ts";
import { Payment } from "./payments.ts";

/** What is known of a payroll from before its transaction leaves. It is there once: so is the payment. */
export const Record = Schema.Struct({
  /** The lines of the file as they were signed. */
  rows: Schema.Array(Schema.String),
  chainId: Schema.Number,
  from: Address.wireSchema,
  payments: Schema.Array(Payment),
  nonce: Schema.Number,
  hash: Hash.schema,
  /** The signed transaction: the same bytes can be sent again and again, and pay once. */
  raw: Hex.schema,
  /** Once it is in a block. */
  paid: Schema.optionalKey(
    Schema.Struct({
      block: Schema.BigIntFromString,
      blockHash: Hash.schema,
      /** What the gas cost, in wei. */
      gas: Schema.BigIntFromString,
      /** The numbers of the lines the chain has no trace of. */
      doubts: Schema.Array(Schema.Number),
    }),
  ),
});
export type Record = typeof Record.Type;

const Json = Schema.fromJsonString(Record, { space: 2 });

/** The record was not written. The message says if something was sent. */
export class NotSaved extends Data.TaggedError("NotSaved")<{ readonly message: string }> {}

/** The record is there and says nothing that can be read: nobody knows from it whether it was paid. */
export class Unreadable extends Data.TaggedError("Unreadable")<{ readonly message: string }> {}

/** `payroll.csv` has its record beside it, in `payroll.csv.paid.json`. */
export const fileOf = (payroll: string) => `${payroll}.paid.json`;

/** What a line pays, whatever its place in the file. */
export const rowsOf = (rows: ReadonlyArray<Row>) =>
  rows.map(({ to, amount, token }) => `${to},${amount},${token}`);

/** The record of a payroll, if it was ever signed. */
export const read = Effect.fnUntraced(function* (file: string) {
  const files = yield* FileSystem.FileSystem;
  if (!(yield* files.exists(file))) return undefined;
  return yield* Schema.decodeEffect(Json)(yield* files.readFileString(file)).pipe(
    Effect.mapError(({ message }) => {
      const advice = "Look at the account in an explorer before you delete the file";
      return new Unreadable({
        message: `${file} cannot be read, and this payroll may be paid already. ${advice}. ${message}`,
      });
    }),
  );
});

/**
 * Writes the record beside its place and down to the disk, then puts it there: whatever stops the
 * program or the machine, the file is whole or is not there. The first time, `isNew`, it fails when
 * there is one already: of two programs that pay the same file, one goes on.
 */
export const write = (file: string, record: Record, { isNew }: { readonly isNew: boolean }) =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const beside = `${file}.${process.pid}.tmp`;
    const text = yield* Schema.encodeEffect(Json)(record);
    // It says who earns what: for its owner alone.
    const written = yield* files.open(beside, { flag: "w", mode: 0o600 });
    yield* Effect.gen(function* () {
      yield* written.writeAll(new TextEncoder().encode(text));
      yield* written.sync;
      yield* isNew ? files.link(beside, file) : files.rename(beside, file);
    }).pipe(Effect.ensuring(Effect.ignore(files.remove(beside, { force: true }))));
    const folder = yield* files.open(path.dirname(file), { flag: "r" });
    yield* folder.sync;
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) => {
      const isThere = error._tag === "PlatformError" && error.reason._tag === "AlreadyExists";
      const why = isThere ? "another run signed this payroll a moment ago" : error.message;
      const so = isNew ? "This run sent nothing" : `The payroll is paid, by ${record.hash}`;
      return new NotSaved({ message: `${file} was not written: ${why}. ${so}` });
    }),
  );
