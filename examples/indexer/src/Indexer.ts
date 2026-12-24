import { Context, Effect, Layer, Ref, Result, Schedule, Stream } from "effect";
import { Block, Call, Erc20, Ev, Transport } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { events, label, type Page, type Source } from "./source.ts";
import { Store } from "./Store.ts";

/** Where a source stands: the last block saved, the head of its chain, and why it is stuck. */
export interface Status extends Source {
  readonly savedBlock: bigint | undefined;
  readonly headBlock: bigint | undefined;
  readonly error: string | undefined;
}

/** After a failure: one second, then twice as long each time, and at most thirty. */
const patiently = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("30 seconds")]);

/** Deeper than any reorg of the chains that are followed. */
const REORG = 64n;

/**
 * Where to go on from. A reorg that happened while nothing was indexing is found here: the last
 * block saved that is still on the chain is before it. And `Ev.pages` never goes back before the
 * block it starts at, so it starts lower than a reorg can reach: `save` replaces what was there.
 */
const resume = Effect.fn("resume")(function* (source: Source) {
  const { savedBlocks } = yield* Store;
  for (const saved of yield* savedBlocks(source)) {
    const block = yield* Eth.getBlockByNumber(saved.number, false);
    if (block?.hash === saved.hash) {
      const start = saved.number + 1n - REORG;
      return start > source.fromBlock ? start : source.fromBlock;
    }
  }
  return source.fromBlock;
});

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
      new Map(
        sources.map((source): [Source, Status] => [
          source,
          { ...source, savedBlock: undefined, headBlock: undefined, error: undefined },
        ]),
      ),
    );
    const report = (source: Source, change: Partial<Status>) =>
      Ref.update(progress, (all) => new Map(all).set(source, { ...all.get(source)!, ...change }));

    /** Tells why a stream stopped, in the log and in the status, before it is started again. */
    const explain = (source: Source) => (error: { readonly message: string }) =>
      Effect.logWarning(`${label(source)}: ${error.message}`).pipe(
        Effect.andThen(report(source, { error: error.message })),
      );

    const save = Effect.fnUntraced(function* (source: Source, page: Page) {
      const { savedBlock } = (yield* Ref.get(progress)).get(source)!;
      yield* store.save(source, page);
      yield* report(source, { savedBlock: page.toBlock, error: undefined });
      if (savedBlock !== undefined && page.fromBlock <= savedBlock) {
        yield* Effect.log(
          `${label(source)}: a reorg replaced blocks ${page.fromBlock} to ${savedBlock}`,
        );
      }
      if (page.events.length > 0) {
        yield* Effect.log(
          `${label(source)}: ${page.events.length} events in blocks ${page.fromBlock} to ${page.toBlock}`,
        );
      }
    });

    /** The past of a source, then each new block, for as long as the program runs. */
    const follow = (source: Source) =>
      Stream.unwrap(
        Effect.gen(function* () {
          yield* describe(source);
          const fromBlock = yield* resume(source);
          return Ev.pages(events, { address: source.address, fromBlock });
        }),
      ).pipe(
        // Before the retry: a page that could not be saved is read again, as one that was not read.
        Stream.mapEffect((page) => save(source, page)),
        Transport.on(source.chainId),
        Stream.tapError(explain(source)),
        Stream.retry(patiently),
        Stream.runDrain,
      );

    const followHead = (source: Source) =>
      Block.watch.pipe(
        Transport.on(source.chainId),
        Stream.retry(patiently),
        Stream.runForEach((head) => report(source, { headBlock: head.number })),
      );

    yield* Effect.forEach(
      sources,
      (source) => Effect.all([follow(source), followHead(source)], { concurrency: 2 }),
      { concurrency: "unbounded" },
    ).pipe(Effect.forkScoped);

    return { status: Effect.map(Ref.get(progress), (all) => [...all.values()]) };
  });

/** Follows every source into the store, from when its layer is built until it is closed. */
export class Indexer extends Context.Service<
  Indexer,
  { readonly status: Effect.Effect<ReadonlyArray<Status>> }
>()("indexer/Indexer") {
  static layer = (sources: ReadonlyArray<Source>) => Layer.effect(Indexer)(make(sources));
}
