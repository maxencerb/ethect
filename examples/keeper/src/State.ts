import {
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  type PlatformError,
  Schema,
  SynchronizedRef,
} from "effect";
import { Address, Hex, Tx } from "@ethect/core";

/** A transaction that was sent, and is in no block yet as far as we know. */
export const InFlight = Schema.Struct({
  borrower: Address.schema,
  /** The call, to send it again with more fees. */
  to: Address.schema,
  data: Hex.schema,
  pending: Tx.pendingSchema,
});
export type InFlight = typeof InFlight.Type;

const Saved = Schema.Struct({
  /** The day `spent` is about, as `2026-01-31`, in UTC. */
  day: Schema.String,
  /** The gas paid that day, in wei. */
  spent: Schema.BigIntFromString,
  inFlight: Schema.Array(InFlight),
});
type Saved = typeof Saved.Type;

const Json = Schema.fromJsonString(Saved);

const today = Effect.map(DateTime.now, DateTime.formatIsoDateUtc);

/** The most a transaction can cost, in wei. */
export const costAtMost = (fields: Tx.Fields | undefined) =>
  (fields?.gas ?? 0n) * (fields?.maxFeePerGas ?? 0n);

/** What a pending of our own key went out with. */
export const sentWith = (pending: Tx.Pending) =>
  pending._tag === "Transactions" ? pending.fields?.[0] : undefined;

const make = Effect.fn("State.make")(function* (file: string, gasPerDay: bigint) {
  const files = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* files.makeDirectory(path.dirname(file), { recursive: true });

  const saved = (yield* files.exists(file))
    ? yield* Effect.flatMap(files.readFileString(file), Schema.decodeEffect(Json))
    : { day: yield* today, spent: 0n, inFlight: [] };

  const current = yield* SynchronizedRef.make({
    saved,
    /** The most that what is in flight can still cost, by borrower. */
    reserved: new Map(
      saved.inFlight.map(({ borrower, pending }) => [borrower, costAtMost(sentWith(pending))]),
    ),
  });

  /** Written beside, then moved in place: a crash leaves the old file or the new one. */
  const write = Effect.fnUntraced(function* (next: Saved) {
    yield* files.writeFileString(
      `${file}.tmp`,
      yield* Effect.orDie(Schema.encodeEffect(Json)(next)),
    );
    yield* files.rename(`${file}.tmp`, file);
    return next;
  });

  return State.of({
    inFlight: Effect.map(SynchronizedRef.get(current), ({ saved }) => saved.inFlight),

    reserve: Effect.fn("State.reserve")(function* (borrower, wei) {
      const day = yield* today;
      return yield* SynchronizedRef.modify(current, ({ saved, reserved }) => {
        const spent = saved.day === day ? saved.spent : 0n;
        const next = new Map(reserved).set(borrower, wei);
        const total = [...next.values()].reduce((sum, each) => sum + each, spent);
        return total > gasPerDay ? [false, { saved, reserved }] : [true, { saved, reserved: next }];
      });
    }),

    put: Effect.fn("State.put")(function* (entry) {
      yield* SynchronizedRef.updateEffect(current, ({ saved, reserved }) => {
        const others = saved.inFlight.filter(({ borrower }) => borrower !== entry.borrower);
        return Effect.map(write({ ...saved, inFlight: [...others, entry] }), (saved) => ({
          saved,
          reserved,
        }));
      });
    }),

    settle: Effect.fn("State.settle")(function* (borrower, gas) {
      const day = yield* today;
      yield* SynchronizedRef.updateEffect(current, ({ saved, reserved }) => {
        const left = new Map(reserved);
        left.delete(borrower);
        return Effect.map(
          write({
            day,
            spent: (saved.day === day ? saved.spent : 0n) + gas,
            inFlight: saved.inFlight.filter((entry) => entry.borrower !== borrower),
          }),
          (saved) => ({ saved, reserved: left }),
        );
      });
    }),
  });
});

/**
 * What must outlive the process: what is in flight, so that a restart waits for it in place of
 * sending it twice, and what was spent on gas today.
 */
export class State extends Context.Service<
  State,
  {
    readonly inFlight: Effect.Effect<ReadonlyArray<InFlight>>;
    /**
     * Sets aside the most a transaction for this borrower can cost, in place of what was set
     * aside for it before. `false` when the budget of the day has no room for it.
     */
    readonly reserve: (borrower: Address.Address, wei: bigint) => Effect.Effect<boolean>;
    readonly put: (entry: InFlight) => Effect.Effect<void, PlatformError.PlatformError>;
    /** The transaction for this borrower is over, or was never sent. It cost `gas` wei. */
    readonly settle: (
      borrower: Address.Address,
      gas: bigint,
    ) => Effect.Effect<void, PlatformError.PlatformError>;
  }
>()("keeper/State") {
  static layer = (file: string, gasPerDay: bigint) => Layer.effect(State)(make(file, gasPerDay));
}
