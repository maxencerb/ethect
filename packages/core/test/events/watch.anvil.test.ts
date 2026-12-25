import { assert } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Block, Ev } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Approval, Token, Transfer } from "../contract/definitions.ts";
import { everyTransport } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { blocksLive, collecting, send, setup, told, watching } from "./kit.ts";

// Over HTTP the node is asked: a test does not wait for the pace of a chain.
const quickly = Effect.provideService(Block.Interval, "20 millis");

const values = (events: ReadonlyArray<{ readonly value: bigint }>) =>
  events.map((event) => Number(event.value));

const upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

/** A transfer by where it is among those of its watcher: its value, with a `-` when it was taken back. */
const signed = (events: ReadonlyArray<Ev.Emitted & { readonly value: bigint }>) =>
  events.map((event) => `${event.log.removed ? "-" : "+"}${event.value}`);

const sources = { subscription: Ev.subscription, filter: Ev.filter, polling: Ev.polling };

everyTransport("Ev.watch", (it) => {
  it.effect("gives the past first, then each event as it happens, in order", () =>
    Effect.gen(function* () {
      const { address, bob, mint, mintTogether } = yield* setup;
      const first = (yield* mint(bob, 1n)).blockNumber;
      yield* mint(bob, 2n);
      const { seen, until } = yield* collecting(Ev.watch(Transfer, { address, fromBlock: first }));
      yield* until(2);
      const { blockNumber } = yield* Effect.andThen(mintTogether(bob, [3n, 4n]), mint(bob, 5n));
      // Nothing more is emitted: over a socket the past was read once the node had the
      // subscription, so the last event does not wait for a next one.
      yield* until(5);
      // the same over every transport: where each event is, and in which order
      assert.deepStrictEqual(seen.map(told), [
        `+1@${first}`,
        `+2@${first + 1n}`,
        `+3@${blockNumber - 1n}`,
        `+4@${blockNumber - 1n}`,
        `+5@${blockNumber}`,
      ]);
      assert.deepStrictEqual(
        seen.map((event) => event.log.logIndex),
        [0, 0, 0, 1, 0],
      );
      assert.isTrue(seen.every((event) => event instanceof Transfer && event.to === bob));
      // and none came twice
      assert.deepStrictEqual(new Set(seen.map(told)).size, seen.length);
    }).pipe(quickly),
  );

  it.effect("misses no event and gives none twice when it starts while they are emitted", () =>
    Effect.gen(function* () {
      const { address, bob, mint, probe } = yield* setup;
      let minted = 0;
      yield* Effect.forkScoped(
        Effect.forEach(upTo(40), (value) =>
          Effect.andThen(
            mint(bob, BigInt(value)),
            Effect.sync(() => (minted = value)),
          ),
        ),
      );
      // the past is being written while it is read, and the events go on after it
      yield* Effect.repeat(Effect.sleep("2 millis"), { until: () => minted >= 10 });
      const { real, until } = yield* watching(
        Ev.watch(Transfer, { address, fromBlock: 0n }),
        probe,
      );
      assert.deepStrictEqual(values(yield* until(40)), upTo(40));
      yield* Effect.sleep("100 millis");
      assert.strictEqual(real().length, 40);
    }).pipe(quickly),
  );

  it.effect("without a block to start from, gives what happens from then on", () =>
    Effect.gen(function* () {
      const { address, bob, mint, probe } = yield* setup;
      yield* mint(bob, 1n);
      const { real, until } = yield* watching(Ev.watch(Transfer, { address }), probe);
      yield* mint(bob, 2n);
      yield* mint(bob, 3n);
      // the event that was there before it started is not given
      assert.deepStrictEqual(values(yield* until(2)), [2, 3]);
      assert.deepStrictEqual(values(real()), [2, 3]);
    }).pipe(quickly),
  );

  it.effect("with confirmations, gives an event once it is that deep, and not before", () =>
    Effect.gen(function* () {
      const { address, bob, mint } = yield* setup;
      yield* blocksLive;
      const fromBlock = (yield* Eth.blockNumber()) + 1n;
      const { seen, until } = yield* collecting(
        Ev.watch(Transfer, { address, fromBlock, confirmations: 3 }),
      );
      const { blockNumber } = yield* mint(bob, 1n);
      yield* Chain.mine(2);
      // two blocks after it: not deep enough
      yield* Effect.sleep("300 millis");
      assert.deepStrictEqual(seen, []);
      yield* Chain.mine();
      const [event] = yield* until(1);
      assert.strictEqual(event!.log.blockNumber, blockNumber);
      assert.isAtLeast(Number(yield* Eth.blockNumber()), Number(blockNumber) + 3);
      // and the next one, three blocks after it
      yield* mint(bob, 2n);
      yield* Chain.mine(3);
      assert.deepStrictEqual(values(yield* until(2)), [1, 2]);
    }).pipe(quickly),
  );

  it.effect("gives the events of several definitions, told apart by their tag", () =>
    Effect.gen(function* () {
      const { address, alice, bob, mint, probe } = yield* setup;
      const { until } = yield* watching(Ev.watch([Transfer, Approval], { address }), probe);
      yield* mint(alice, 5n);
      yield* send(alice, { to: address, data: Token.approve(bob, 2n) });
      yield* send(alice, { to: address, data: Token.transfer(bob, 1n) });
      assert.deepStrictEqual(
        (yield* until(3)).map((event) => `${event._tag} ${event.value}`),
        ["Transfer 5", "Approval 2", "Transfer 1"],
      );
    }).pipe(quickly),
  );

  for (const [name, source] of Object.entries(sources)) {
    it.effect(
      `through a reorg, takes back what was lost, then gives the new events: Ev.${name}`,
      () =>
        Effect.gen(function* () {
          const { address, bob, mint, probe } = yield* setup;
          const { until } = yield* watching(
            Ev.watch(Transfer, { address }).pipe(Stream.provideService(Ev.Source, source)),
            probe,
          );
          yield* mint(bob, 1n);
          yield* mint(bob, 2n);
          yield* mint(bob, 3n);
          yield* until(3);
          // the blocks of 2 and 3 are replaced by blocks that hold nothing
          yield* Chain.reorg(2);
          yield* mint(bob, 4n);
          assert.deepStrictEqual(signed(yield* until(6)), ["+1", "+2", "+3", "-2", "-3", "+4"]);
        }).pipe(quickly),
    );
  }

  it.effect.each([1, 12])(
    "on a node that is reset, takes all back, then gives the events of its new chain: %i",
    (blocks) =>
      Effect.gen(function* () {
        const { address, bob, mint } = yield* setup;
        const { seen, until, when } = yield* collecting(
          Ev.watch(Transfer, { address, fromBlock: 0n }),
        );
        yield* Effect.forEach(upTo(5), (value) => mint(bob, BigInt(value)));
        yield* until(5);
        // the socket stays open, and the filter stays installed
        yield* Anvil.reset();
        const again = yield* setup;
        assert.strictEqual(again.address, address);
        const values = upTo(blocks).map((value) => 100 + value);
        yield* Effect.forEach(values, (value) => again.mint(bob, BigInt(value)));
        yield* when(() => seen.length >= 10 + blocks);
        // each lost one once, oldest first, and each new one once, in order
        const all = signed(seen);
        const isLost = (event: string) => event.startsWith("-");
        assert.deepStrictEqual(all.filter(isLost), ["-1", "-2", "-3", "-4", "-5"]);
        assert.deepStrictEqual(
          all.filter((event) => !isLost(event)),
          [...upTo(5), ...values].map((value) => `+${value}`),
        );
      }).pipe(quickly),
  );
});
