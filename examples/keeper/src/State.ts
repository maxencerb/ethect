import {
  Context,
  Data,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Schema,
  SynchronizedRef,
} from "effect";
import { Address, Hash, Hex } from "@ethect/core";

const Integer = Schema.BigIntFromString;

/** What is known of a nonce, from before its transaction leaves until the nonce is used. */
export const Note = Schema.Struct({
  nonce: Schema.Number,
  /** In words, such as `The liquidation of 0x…`: there is one note of a name at a time. */
  what: Schema.String,
  /** What it takes from the wallet, in the smallest unit of the loan token. */
  repays: Integer,
  /** The last version, signed: to send it again, and to sign it with more fees. */
  raw: Hex.schema,
  /** Who signed it, and for which chain. A note of an earlier version does not say. */
  from: Schema.optionalKey(Address.schema),
  chainId: Schema.optionalKey(Schema.Number),
  /** All that was ever signed at this nonce, the last one last: any of them can be mined. */
  hashes: Schema.Array(Hash.schema),
  /** The most any of them can cost, in wei. */
  costs: Integer,
});
export type Note = typeof Note.Type;

const Saved = Schema.Struct({
  /** The day `spent` is about, as `2026-01-31`, in UTC. */
  day: Schema.String,
  /** What the nonces that were used that day cost, in wei. */
  spent: Integer,
  notes: Schema.Array(Note),
});
type Saved = typeof Saved.Type;

const Json = Schema.fromJsonString(Saved);

/** Nothing was sent, and why. Those of one `topic` are one alert. */
export class NotSent extends Data.TaggedError("NotSent")<{
  readonly topic: string;
  readonly message: string;
}> {}

/** What was sent may still be on its way: nothing starts without it, and the file stays. */
export class Unreadable extends Data.TaggedError("Unreadable")<{ readonly message: string }> {}

const make = Effect.fn("State.make")(function* (file: string, gasPerDay: bigint) {
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* files.makeDirectory(path.dirname(file), { recursive: true });

  const today = Effect.map(DateTime.now, DateTime.formatIsoDateUtc);
  const current = yield* SynchronizedRef.make<Saved>(
    (yield* files.exists(file))
      ? yield* Effect.flatMap(files.readFileString(file), Schema.decodeEffect(Json)).pipe(
          Effect.mapError(({ message }) => {
            const advice = "Look up what its account has sent before you remove it";
            return new Unreadable({ message: `${file} cannot be read. ${advice}. ${message}` });
          }),
        )
      : { day: yield* today, spent: 0n, notes: [] },
  );

  /** Written beside, down to the disk, then moved in place: a crash leaves a whole file. */
  const write = Effect.fnUntraced(function* (next: Saved) {
    const text = yield* Effect.orDie(Schema.encodeEffect(Json)(next));
    const beside = yield* files.open(`${file}.tmp`, { flag: "w" });
    yield* beside.writeAll(new TextEncoder().encode(text));
    yield* beside.sync;
    yield* files.rename(`${file}.tmp`, file);
    return next;
  }, Effect.scoped);

  /** The notes without some of them, and what was spent today. */
  const without = Effect.fnUntraced(function* (saved: Saved, isOut: (note: Note) => boolean) {
    const day = yield* today;
    return {
      day,
      spent: saved.day === day ? saved.spent : 0n,
      notes: saved.notes.filter((note) => !isOut(note)),
    };
  });

  return State.of({
    notes: Effect.map(SynchronizedRef.get(current), ({ notes }) => notes),

    put: (note) =>
      SynchronizedRef.updateEffect(
        current,
        Effect.fnUntraced(function* (saved) {
          // Signed again at another nonce, when somebody else used the first one: one of a name.
          const { day, spent, notes } = yield* without(
            saved,
            ({ nonce, what }) => nonce === note.nonce || what === note.what,
          );
          const next = { day, spent, notes: [...notes, note] };
          if (next.notes.reduce((sum, each) => sum + each.costs, spent) > gasPerDay) {
            const message = "the gas budget of the day is spent";
            return yield* new NotSent({ topic: "budget", message });
          }
          return yield* write(next).pipe(
            Effect.mapError(({ message }) => new NotSent({ topic: "file", message })),
          );
        }),
      ),

    end: (nonce, cost) =>
      SynchronizedRef.updateEffect(
        current,
        Effect.fnUntraced(function* (saved) {
          const { day, spent, notes } = yield* without(saved, (note) => note.nonce === nonce);
          return yield* write({ day, spent: spent + cost, notes });
        }),
      ),
  });
});

/**
 * What must outlive the process: a note for each nonce that is in use, written before anything
 * is sent, and what was spent on gas today. A restart goes on from the notes.
 */
export class State extends Context.Service<
  State,
  {
    readonly notes: Effect.Effect<ReadonlyArray<Note>>;
    /** Saves a note, in place of the one of its nonce or of its name. Fails when the budget has no room for it. */
    readonly put: (note: Note) => Effect.Effect<void, NotSent>;
    /** The nonce is used, and cost this much, in wei. */
    readonly end: (nonce: number, cost: bigint) => Effect.Effect<void, PlatformError.PlatformError>;
  }
>()("keeper/State") {
  static layer = (file: string, gasPerDay: bigint) => Layer.effect(State)(make(file, gasPerDay));
}
