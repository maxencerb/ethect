import { Cause, Context, DateTime, Effect, Layer, Ref, Result, Schedule, Stream } from "effect";
import { Call, Erc20, Ev, Transport } from "@ethect/core";
import { events, label, type Page, type Source } from "./source.ts";
import { Store } from "./Store.ts";

/** Where a source stands. Nothing is known of it before its first page. */
export interface Status extends Source {
  readonly savedBlock?: bigint;
  /** When that was, for a health check: a page comes with each block. */
  readonly savedAt?: DateTime.Utc;
  /** The head of its chain when the last page was read. */
  readonly headBlock?: bigint;
  /** Why it is stuck, in words that anybody may read. The log has the rest. */
  readonly error?: string | undefined;
}

/** What the status says of a failure. A node may write of its owner in its own words. */
const words: Record<string, string | undefined> = {
  TransportError: "The node is away or busy",
  RpcError: "The node refuses a request",
  SqlError: "The database fails",
};

/** A bug as a failure, and its stack in the log: the source is stuck, and the others go on. */
const asFailure = (defect: unknown) =>
  Stream.unwrap(
    Effect.as(Effect.logError(defect), Stream.fail(new Cause.UnknownError(defect, "A bug"))),
  );

/** After a failure: one second, then twice as long each time, and at most thirty. */
const patiently = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("30 seconds")]);

/** The name of the token and its decimals. A token may have neither: they are optional in ERC-20. */
const describe = Effect.fn("describe")(function* (source: Source) {
  const { saveToken } = yield* Store;
  const token = Erc20(source.address);
  const [symbol, decimals] = yield* Call.all([token.symbol(), token.decimals()], {
    mode: "result",
  });
  yield* saveToken(source, {
    symbol: Result.getOrElse(symbol, () => null),
    decimals: Result.getOrElse(decimals, () => null),
  });
});

const make = (sources: ReadonlyArray<Source>) =>
  Effect.gen(function* () {
    const store = yield* Store;
    const progress = yield* Ref.make(
      new Map(sources.map((source): [Source, Status] => [source, source])),
    );
    const report = (source: Source, change: Partial<Status>) =>
      Ref.update(progress, (all) => new Map(all).set(source, { ...all.get(source)!, ...change }));

    /** Tells why a stream stopped, in the log and in the status, before it is started again. */
    const explain =
      (source: Source) => (error: { readonly _tag: string; readonly message: string }) =>
        Effect.logWarning(`${label(source)}: ${error.message}`).pipe(
          Effect.andThen(
            report(source, { error: words[error._tag] ?? "Something fails on our side" }),
          ),
        );

    const save = Effect.fnUntraced(function* (source: Source, page: Page) {
      yield* store.save(source, page);
      yield* report(source, {
        savedBlock: page.toBlock,
        savedAt: yield* DateTime.now,
        headBlock: page.head,
        error: undefined,
      });
      if (page.replaces) {
        yield* Effect.log(`${label(source)}: a reorg replaced block ${page.fromBlock} and after`);
      }
      if (page.events.length > 0) {
        yield* Effect.log(
          `${label(source)}: ${page.events.length} events in blocks ${page.fromBlock} to ${page.toBlock}`,
        );
      }
    });

    /**
     * The past of a source, then each new block, for as long as the program runs. It goes on from
     * the last page saved, and a reorg that happened while nothing was indexing is found there.
     */
    const follow = (source: Source) =>
      Stream.unwrap(
        Effect.gen(function* () {
          yield* describe(source);
          const { address, fromBlock } = source;
          return Ev.pages(events, { address, fromBlock, after: yield* store.ends(source) });
        }),
      ).pipe(
        // Before the retry: a page that could not be saved is read again, as one that was not read.
        Stream.mapEffect((page) => save(source, page)),
        Transport.on(source.chainId),
        Stream.catchDefect(asFailure),
        Stream.tapError(explain(source)),
        Stream.retry(patiently),
        Stream.runDrain,
      );

    yield* Effect.forEach(sources, follow, { concurrency: "unbounded" }).pipe(Effect.forkScoped);

    return { status: Effect.map(Ref.get(progress), (all) => [...all.values()]) };
  });

/** Follows every source into the store, from when its layer is built until it is closed. */
export class Indexer extends Context.Service<
  Indexer,
  { readonly status: Effect.Effect<ReadonlyArray<Status>> }
>()("indexer/Indexer") {
  static layer = (sources: ReadonlyArray<Source>) => Layer.effect(Indexer)(make(sources));
}
