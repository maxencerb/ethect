import { describe, expectTypeOf, it } from "@effect/vitest";
import { type Context, type Effect, Schedule, Stream } from "effect";
import {
  Abi,
  type Address,
  Block,
  Ev,
  type Hash,
  type Hex,
  type Transport,
} from "../../src/index.ts";
import type { Log } from "../../src/rpc.ts";
import { Approval, Transfer } from "../contract/definitions.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const hash: Hash.Hash = `0x${"c0".repeat(32)}`;

class Named extends Ev.make("Named", {
  owner: Abi.indexed(Abi.address),
  name: Abi.indexed(Abi.string, "hash"),
  text: Abi.string,
}) {}

type Failure = Transport.Error | Abi.Error;
type Followed = Failure | Ev.Replaced;

// The assertions are checked by `vp check`: the effects and streams built here are never run.
describe("types of the events of a chain", () => {
  it("past events are the instances of the events asked for", () => {
    expectTypeOf(Ev.logs(Transfer)).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<Transfer>, Failure, Transport.Transport>
    >();
    expectTypeOf(Ev.logs([Transfer, Approval], { fromBlock: 0n })).toEqualTypeOf<
      Effect.Effect<ReadonlyArray<Transfer | Approval>, Failure, Transport.Transport>
    >();
  });

  it("a filter takes the indexed fields of one event, each as a value or as several", () => {
    const filter: Ev.Filter<typeof Transfer> = {
      address: [alice, bob],
      args: { from: alice, to: [alice, bob] },
      fromBlock: "finalized",
      toBlock: { blockHash: hash },
    };
    expectTypeOf(filter.args).toEqualTypeOf<
      | {
          readonly from?: Address.Address | ReadonlyArray<Address.Address>;
          readonly to?: Address.Address | ReadonlyArray<Address.Address>;
        }
      | undefined
    >();
    // a field whose topic is a hash is matched by the hash
    expectTypeOf<NonNullable<Ev.Filter<typeof Named>["args"]>["name"]>().toEqualTypeOf<
      Hex.Hex | ReadonlyArray<Hex.Hex> | undefined
    >();
    // never called: a filter is only written to say that it cannot be
    const refused = () => {
      // @ts-expect-error `value` is in the data of a log: no node can be asked to match it
      void Ev.logs(Transfer, { args: { value: 1n } });
      // @ts-expect-error a field takes the values of its type
      void Ev.logs(Transfer, { args: { from: 1n } });
      // @ts-expect-error fields are matched for one event
      void Ev.logs([Transfer, Approval], { args: { from: alice } });
    };
    expectTypeOf(refused).toBeFunction();
  });

  it("events as they happen are a stream that needs the transport and nothing else", () => {
    expectTypeOf(Ev.watch(Transfer, { address: alice, confirmations: 5 })).toEqualTypeOf<
      Stream.Stream<Transfer, Followed, Transport.Transport>
    >();
    expectTypeOf(Ev.watch([Transfer, Approval], { interval: "2 seconds" })).toEqualTypeOf<
      Stream.Stream<Transfer | Approval, Followed, Transport.Transport>
    >();
    expectTypeOf(
      Ev.watch(Transfer, { retry: Schedule.spaced("5 seconds"), confirmations: "safe" }),
    ).toEqualTypeOf<Stream.Stream<Transfer, Followed, Transport.Transport>>();
    // it is given the failure of the node, and it cannot fail or need a service
    expectTypeOf<NonNullable<Ev.WatchOptions<typeof Transfer>["retry"]>>().toEqualTypeOf<
      Schedule.Schedule<unknown, Transport.Error>
    >();
    const refused = () =>
      // @ts-expect-error a watch has no last block: `Ev.pages` has one
      Ev.watch(Transfer, { toBlock: 10n });
    expectTypeOf(refused).toBeFunction();
  });

  it("a page is a range of blocks, the hash of its last one, and its events", () => {
    const pages = Ev.pages(Transfer, { fromBlock: 0n, toBlock: 100n, confirmations: 12 });
    expectTypeOf(pages).toEqualTypeOf<
      Stream.Stream<Ev.Page<typeof Transfer>, Followed, Transport.Transport>
    >();
    expectTypeOf<Ev.Page<typeof Transfer>>().toEqualTypeOf<{
      readonly fromBlock: bigint;
      readonly toBlock: bigint;
      readonly hash: Hash.Hash;
      readonly replaces: boolean;
      readonly head: bigint;
      readonly ends: ReadonlyArray<Ev.Cursor>;
      readonly events: ReadonlyArray<Transfer>;
    }>();
    // what a page says to go on from is what `after` takes, as it is
    expectTypeOf<Ev.Page<typeof Transfer>["ends"]>().toEqualTypeOf<
      NonNullable<Ev.PagesOptions<typeof Transfer>["after"]>
    >();
    expectTypeOf(
      Ev.pages(Transfer, { after: [{ toBlock: 4n, hash: "0x12" as Hash.Hash }], maxRange: 500 }),
    ).toEqualTypeOf(pages);
    const refused = () =>
      // @ts-expect-error the pages end at a block that has a number
      Ev.pages(Transfer, { toBlock: "latest" });
    expectTypeOf(refused).toBeFunction();
  });

  it("a key it does not know is refused, in options kept in a variable too", () => {
    const range = { address: alice, fromBlock: 1n, toBlock: 5n };
    const ofBlock = { address: alice, blockHash: hash };
    const polled = { address: alice, pollingInterval: 1_000 };
    void (() => [
      // @ts-expect-error give { blockHash } to `fromBlock` and to `toBlock`: the latest block was read
      Ev.logs(Transfer, ofBlock),
      // @ts-expect-error Ev.pages takes it. A watch has no last block: it did not end
      Ev.watch(Transfer, range),
      // @ts-expect-error give `interval`
      Ev.watch(Transfer, polled),
      // @ts-expect-error nor do the pages know it
      Ev.pages(Transfer, ofBlock),
    ]);
    expectTypeOf(Ev.logs(Transfer, range)).toEqualTypeOf(Ev.logs(Transfer));
    expectTypeOf(Ev.pages(Transfer, range)).toEqualTypeOf(Ev.pages(Transfer));
    const deep = { address: [alice], confirmations: 5 };
    expectTypeOf(Ev.watch(Transfer, deep)).toEqualTypeOf(Ev.watch(Transfer));
    // a function of the program over any events hands its options on
    const logs = <const E extends Ev.Events>(events: E, filter?: Ev.Filter<E>) =>
      Ev.logs(events, filter);
    const watch = <const E extends Ev.Events>(events: E, options: Ev.WatchOptions<E>) =>
      Ev.watch(events, { ...options, confirmations: 2 });
    const pages = <const E extends Ev.Events>(events: E, options?: Ev.PagesOptions<E>) =>
      Ev.pages(events, options);
    void [logs, watch, pages];
  });

  it("a key it does not know is refused in a sentence, which names it and the right one", () => {
    // The compiler shows the type of such a key: "Type 'bigint' is not assignable to type '…'".
    // That sentence is the one value the key takes, so this compiles while the words are these.
    void (() => [
      Ev.logs(Transfer, {
        blockHash:
          "`blockHash` is no option of Ev.logs: give { blockHash } to `fromBlock` and to `toBlock`",
        confirmations: "`confirmations` is no option of Ev.logs: Ev.pages takes it",
        strict: "`strict` is no option of Ev.logs",
      }),
      Ev.watch(Transfer, {
        toBlock: "`toBlock` is no option of Ev.watch: Ev.pages takes it",
        pollingInterval: "`pollingInterval` is no option of Ev.watch: give `interval`",
        onLogs: "`onLogs` is no option of Ev.watch",
      }),
      Ev.pages(Transfer, {
        toBlock: 5n,
        pollingInterval: "`pollingInterval` is no option of Ev.pages: give `interval`",
        onLogs: "`onLogs` is no option of Ev.pages",
      }),
    ]);
    // what has any type fits a sentence: it is refused as before
    const answer: any = 5;
    void (() => [
      // @ts-expect-error the last block of a server's answer
      Ev.watch(Transfer, { toBlock: answer }),
      // @ts-expect-error nor in a variable
      Ev.logs(Transfer, { address: alice, blockHash: answer }),
      // @ts-expect-error nor for the pages
      Ev.pages(Transfer, { pollingInterval: answer }),
    ]);
  });

  it("how logs arrive is a reference, replaced for what is inside", () => {
    expectTypeOf(Ev.Source).toEqualTypeOf<Context.Reference<Ev.Source>>();
    expectTypeOf(Ev.subscription).toEqualTypeOf<Ev.Source>();
    expectTypeOf(Ev.filter).toEqualTypeOf<Ev.Source>();
    expectTypeOf(Ev.polling).toEqualTypeOf<Ev.Source>();
    expectTypeOf<Ev.Source["logs"]>().toEqualTypeOf<
      (filter: {
        readonly address?: Address.Address | ReadonlyArray<Address.Address>;
        readonly topics: ReadonlyArray<Hex.Hex | ReadonlyArray<Hex.Hex> | null>;
        readonly fromBlock: bigint;
      }) => Stream.Stream<Log.Log, Transport.Error | Ev.Replaced, Transport.Transport>
    >();
    const forced = Ev.watch(Transfer).pipe(Stream.provideService(Ev.Source, Ev.polling));
    expectTypeOf(forced).toEqualTypeOf<Stream.Stream<Transfer, Followed, Transport.Transport>>();
    // the pace of what asks a node is the one of the blocks
    const paced = Ev.pages(Transfer).pipe(Stream.provideService(Block.Interval, "1 second"));
    expectTypeOf(paced).toEqualTypeOf<
      Stream.Stream<Ev.Page<typeof Transfer>, Followed, Transport.Transport>
    >();
  });
});
