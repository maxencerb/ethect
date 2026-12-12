import { Effect, Fiber, Stream } from "effect";
import { type Address, Block, Call, type Ev, type Transport } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Token } from "../contract/definitions.ts";
import * as CompiledToken from "../fixtures/contracts/Token.ts";
import * as Chain from "../harness/chain.ts";
import { deploy } from "../harness/deploy.ts";

/** Sends a call as a transaction from `from`, and waits for its receipt. */
export const send = (from: Address.Address, call: Call.Call<unknown, unknown>) =>
  Effect.flatMap(Call.encode(call), ({ to, data, value }) =>
    Eth.sendTransactionSync({ from, ...(to && { to }), data, value }),
  );

/** Sends a call as a transaction that waits in the pool: for a node that mines when told to. */
export const queue = (from: Address.Address, call: Call.Call<unknown, unknown>) =>
  Effect.flatMap(Call.encode(call), ({ to, data, value }) =>
    Eth.sendTransaction({ from, ...(to && { to }), data, value }),
  );

/** The fixture token, deployed, with three accounts of the node. */
export const setup = Effect.gen(function* () {
  const [alice, bob, carol] = yield* Eth.accounts();
  const address = yield* deploy(CompiledToken);
  return {
    /** Where the token is. */
    address,
    alice: alice!,
    bob: bob!,
    carol: carol!,
    /** A mint of nothing, to carol: a `Transfer` of value 0, which a test takes as a probe. */
    probe: send(alice!, { to: address, data: Token.mint(carol!, 0n) }),
    /** Mints to an account, in a block of its own: one `Transfer` from the zero address. */
    mint: (to: Address.Address, value: bigint) =>
      send(alice!, { to: address, data: Token.mint(to, value) }),
    /** Mints in one block, one transaction each: as many `Transfer` as there are values. */
    mintTogether: (
      to: Address.Address | ((value: bigint) => Address.Address),
      values: ReadonlyArray<bigint>,
    ) =>
      Effect.gen(function* () {
        yield* Chain.automine(false);
        yield* Effect.forEach(values, (value) =>
          queue(alice!, {
            to: address,
            data: Token.mint(typeof to === "function" ? to(value) : to, value),
          }),
        );
        yield* Chain.mine();
        yield* Chain.automine(true);
      }),
  };
});

/** What a test compares an event by: where it is, what it holds, and whether it was taken back. */
export const told = (event: Ev.Emitted & { readonly value: bigint }) =>
  `${event.log.removed ? "-" : "+"}${event.value}@${event.log.blockNumber}`;

const waitUntil = (condition: () => boolean) =>
  Effect.repeat(Effect.sleep("5 millis"), { until: () => condition() });

/**
 * Runs a stream in a fiber of its own and notes what it gives. `until` waits for it to have
 * given as many: the clock is the real one, since a node is a real process.
 */
export const collecting = <A, E, R>(stream: Stream.Stream<A, E, R>) =>
  Effect.gen(function* () {
    const seen: Array<A> = [];
    const fiber = yield* stream.pipe(
      Stream.runForEach((item) => Effect.sync(() => seen.push(item))),
      Effect.forkScoped,
    );
    /** Waits for a condition on what was given. A stream that failed is not waited for: its failure is the test's. */
    const when = (condition: () => boolean) =>
      waitUntil(condition).pipe(
        Effect.raceFirst(Effect.flatMap(Fiber.await(fiber), (exit) => exit)),
        Effect.as(seen),
      );
    return { seen, fiber, when, until: (count: number) => when(() => seen.length >= count) };
  });

/**
 * Starts the stream of blocks and returns once it gave its first block. A block mined from
 * then on reaches it: over a transport that pushes, that block was read once the node had the
 * subscription.
 */
export const blocksLive = Effect.gen(function* () {
  const { until } = yield* collecting(Block.watch);
  yield* until(1);
});

/**
 * Emits until a watcher of events is live: `emit` is run until something it emitted arrives,
 * then until what it emitted last has. That last one was emitted after the watcher had read
 * the past: the node pushed it, or a filter gave it, and nothing waits for the next event from
 * then on. `arrived` says whether the watcher gave what was emitted in a block.
 */
export const live = <E, R>(
  emit: Effect.Effect<{ readonly blockNumber: bigint }, E, R>,
  arrived: (blockNumber: bigint) => boolean,
) =>
  Effect.gen(function* () {
    const emitted: Array<bigint> = [];
    const last = () => arrived(emitted.at(-1)!);
    const once = emit.pipe(
      Effect.map(({ blockNumber }) => emitted.push(blockNumber)),
      Effect.andThen(Effect.sleep("20 millis")),
    );
    // what is emitted before the watcher starts never comes: one that does shows it started
    yield* Effect.repeat(once, { until: () => emitted.some(arrived) });
    // The last one is waited for before another is emitted. Emitted at the pace the watcher is
    // asked, on a slow machine each is given one look too late, and the last one never has
    // arrived: a filter asked every 20 milliseconds answered every 40 on a CI runner.
    const settled = Effect.andThen(once, Effect.timeoutOption(waitUntil(last), "1 second"));
    yield* Effect.repeat(settled, { until: last });
  });

/**
 * Watches the transfers of a stream, and returns once the watcher is live. Mints of nothing
 * are emitted until then: they are probes, and are not among what `real` and `until` give.
 */
export const watching = <A extends Ev.Emitted & { readonly value: bigint }, E, R>(
  stream: Stream.Stream<A, E, R>,
  probe: Effect.Effect<{ readonly blockNumber: bigint }, unknown, Transport.Transport>,
) =>
  Effect.gen(function* () {
    const { seen, when } = yield* collecting(stream);
    const real = () => seen.filter((event) => event.value !== 0n);
    yield* live(probe, (blockNumber) =>
      seen.some((event) => event.value === 0n && event.log.blockNumber === blockNumber),
    );
    return {
      real,
      /** Waits for as many transfers that are no probe, and gives them. */
      until: (count: number) =>
        Effect.map(
          when(() => real().length >= count),
          real,
        ),
    };
  });
