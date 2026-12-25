/** Past events, live events and pages of events, as an application writes them against the built package. */
import {
  Abi,
  type AbiError,
  type Address,
  Block,
  Ev,
  type Hash,
  type Hex,
  Transport,
} from "@ethect/core";
import type { Log } from "@ethect/core/rpc";
import { type Context, Effect, Schedule, Stream } from "effect";
import { expectType, type Same } from "./assert.js";

declare const VAULT: Address.Address;
declare const user: Address.Address;
declare const treasury: Address.Address;
declare const nameHash: Hash.Hash;

/** What every function of the events fails with: the transport's failures, or a filter value its field refuses. */
type Failure = Transport.Error | AbiError.AbiError;
/** What a stream of events fails with beside: the chain is another one, or a very deep reorg came. */
type Followed = Failure | Ev.Replaced;

class Deposit extends Ev.make("Deposit", {
  sender: Abi.indexed(Abi.address),
  owner: Abi.indexed(Abi.address),
  assets: Abi.uint256,
  shares: Abi.uint256,
}) {}

class Transfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address),
  to: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}

class Named extends Ev.make("Named", {
  name: Abi.indexed(Abi.string, "hash"),
  text: Abi.string,
}) {}

// --- past events ------------------------------------------------------------------------------
const past = Ev.logs(Deposit, {
  address: VAULT,
  args: { owner: [user, treasury] },
  fromBlock: 19_000_000n,
  toBlock: "finalized",
});
expectType<
  Same<typeof past, Effect.Effect<ReadonlyArray<Deposit>, Failure, Transport.Transport>>
>();

// several events in one request: told apart by their tag
const both = Ev.logs([Transfer, Deposit], { address: [VAULT] });
expectType<Same<Effect.Success<typeof both>, ReadonlyArray<Transfer | Deposit>>>();

// a block is a number, a tag, or named by its hash
Ev.logs(Deposit, { fromBlock: { blockHash: nameHash }, toBlock: "latest" });
// a field whose topic holds a hash is matched by the hash
Ev.logs(Named, { args: { name: [nameHash] } });
// @ts-expect-error the text is not what the topic holds
Ev.logs(Named, { args: { name: "alice" } });
// @ts-expect-error `assets` is not indexed: it is in the data of a log
Ev.logs(Deposit, { args: { assets: 1n } });
// @ts-expect-error fields are matched for one event
Ev.logs([Transfer, Deposit], { args: { owner: user } });

// a filter value its field refuses is a failure with a tag, like every other
const caught = past.pipe(Effect.catchTag("AbiError", () => Effect.succeed([])));
expectType<Same<Effect.Error<typeof caught>, Transport.Error>>();

// --- live events ------------------------------------------------------------------------------
const live = Ev.watch([Transfer, Deposit], { address: VAULT });
expectType<Same<typeof live, Stream.Stream<Transfer | Deposit, Followed, Transport.Transport>>>();

const settled = Ev.watch(Deposit, {
  address: VAULT,
  fromBlock: 19_000_000n,
  confirmations: 5,
  interval: "2 seconds",
});
expectType<Same<typeof settled, Stream.Stream<Deposit, Followed, Transport.Transport>>>();
// @ts-expect-error a watch has no last block
Ev.watch(Deposit, { toBlock: 1n });

// for as long as the program lives: the schedule reads the failure of the node
const patiently = Schedule.spaced("5 seconds").pipe(
  Schedule.setInputType<Transport.Error>(),
  Schedule.tap(({ input }) => Effect.logWarning(input.message)),
);
const always = Ev.watch(Deposit, { address: VAULT, retry: patiently });
expectType<Same<typeof always, Stream.Stream<Deposit, Followed, Transport.Transport>>>();
expectType<
  Same<
    typeof Block.Retry,
    Context.Reference<Schedule.Schedule<unknown, Transport.Error> | undefined>
  >
>();
const blocksAlways = Block.watch.pipe(Stream.provideService(Block.Retry, patiently));
expectType<Same<typeof blocksAlways, typeof Block.watch>>();

// an event knows where it comes from, and whether a reorg took it back
const removed = Stream.filter(live, (event) => event.log.removed);
expectType<Same<Stream.Success<typeof removed>, Transfer | Deposit>>();

// --- pages --------------------------------------------------------------------------------------
const pages = Ev.pages(Deposit, { address: VAULT, fromBlock: 0n, confirmations: 12 });
expectType<
  Same<typeof pages, Stream.Stream<Ev.Page<typeof Deposit>, Followed, Transport.Transport>>
>();
expectType<Same<Ev.Page<typeof Deposit>["events"], ReadonlyArray<Deposit>>>();
expectType<Same<Ev.Page<typeof Deposit>["hash"], Hash.Hash>>();
expectType<Same<Ev.Page<typeof Deposit>["toBlock"], bigint>>();
expectType<Same<Ev.Page<typeof Deposit>["replaces"], boolean>>();
Ev.pages(Deposit, { fromBlock: 0n, toBlock: 100n });
// @ts-expect-error the pages end at a block that has a number
Ev.pages(Deposit, { toBlock: "latest" });

// an indexer: the cursor is the block after the last page
const cursor = pages.pipe(
  Stream.runFold(
    () => 0n,
    (_, page) => page.toBlock + 1n,
  ),
);
expectType<Same<Effect.Success<typeof cursor>, bigint>>();

// the chain was replaced: a failure of its own, which a program answers with an empty store
const startedOver = pages.pipe(Stream.catchTag("EvReplaced", () => Stream.empty));
expectType<Same<Stream.Error<typeof startedOver>, Failure>>();

// --- how logs arrive ----------------------------------------------------------------------------
expectType<Same<typeof Ev.Source, Context.Reference<Ev.Source>>>();
expectType<Same<typeof Ev.subscription, Ev.Source>>();
expectType<Same<typeof Ev.filter, Ev.Source>>();
expectType<Same<typeof Ev.polling, Ev.Source>>();

const polled = live.pipe(Stream.provideService(Ev.Source, Ev.polling));
expectType<Same<typeof polled, typeof live>>();

// a source of one's own: logs from a block on, as a stream
const own: Ev.Source = {
  logs: ({ address, topics, fromBlock }) => {
    expectType<Same<typeof fromBlock, bigint>>();
    expectType<Same<typeof topics, ReadonlyArray<Hex.Hex | ReadonlyArray<Hex.Hex> | null>>>();
    expectType<
      Same<typeof address, Address.Address | ReadonlyArray<Address.Address> | undefined>
    >();
    return Stream.empty;
  },
};
expectType<
  Same<
    ReturnType<typeof own.logs>,
    Stream.Stream<Log.Log, Transport.Error | Ev.Replaced, Transport.Transport>
  >
>();
live.pipe(Stream.provideService(Ev.Source, own));

// the pace of what asks a node that does not push is the one of the blocks
const paced = pages.pipe(Stream.provideService(Block.Interval, "1 second"));
expectType<Same<typeof paced, typeof pages>>();

// on one of several chains, a stream of events says its chain as any stream does
const onBase = Ev.watch(Deposit, { address: VAULT }).pipe(Transport.on(8453));
expectType<
  Same<typeof onBase, Stream.Stream<Deposit, Followed | Transport.UnknownChain, Transport.Chains>>
>();
