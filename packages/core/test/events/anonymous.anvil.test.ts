import { assert } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Abi, Call, Ev, Hash, Hex } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { deploy } from "../harness/deploy.ts";
import { anvil } from "../harness/anvil.ts";
import * as CompiledNotes from "../fixtures/contracts/Notes.ts";
import { collecting, send } from "./kit.ts";

const Notes = Abi.fromJson(CompiledNotes.abi);
const { Filed, LogNote } = Notes;

const LINE = Hash.makeUnsafe(Hex.padEnd(Hex.fromUtf8("line"), 32));

/** The contract, with a way to have it say both of its events: the anonymous one, then the other. */
const setup = Effect.gen(function* () {
  const [alice, bob] = yield* Eth.accounts();
  const address = yield* deploy(CompiledNotes);
  const file = (from: typeof alice, value: bigint) =>
    send(from!, { to: address, data: Notes.file(LINE, value) });
  return { address, alice: alice!, bob: bob!, file };
});

anvil("an anonymous event of a contract", (it) => {
  it.effect("is read from its logs, alone or with the other events of the contract", () =>
    Effect.gen(function* () {
      const { address, alice, bob, file } = yield* setup;
      const { blockNumber: fromBlock, logs } = yield* file(alice, 1n);
      yield* file(bob, 2n);

      const [note] = Ev.decode(LogNote, logs);
      const { data } = yield* Call.encode({ to: address, data: Notes.file(LINE, 1n) });
      assert.strictEqual(note?.sig, Notes.file.selector);
      assert.strictEqual(note?.usr, alice);
      assert.strictEqual(note?.arg1, LINE);
      assert.strictEqual(BigInt(note!.arg2), 1n);
      assert.strictEqual(note?.data, data);

      const filter = { address, fromBlock } as const;
      const notes = yield* Ev.logs(LogNote, filter);
      assert.deepStrictEqual(
        notes.map(({ usr }) => usr),
        [alice, bob],
      );
      const byBob = yield* Ev.logs(LogNote, { ...filter, args: { usr: bob } });
      assert.deepStrictEqual(
        byBob.map(({ arg2 }) => BigInt(arg2)),
        [2n],
      );
      const both = yield* Ev.logs([Filed, LogNote], filter);
      assert.deepStrictEqual(
        both.map(({ _tag }) => _tag),
        ["LogNote", "Filed", "LogNote", "Filed"],
      );
    }),
  );

  it.effect("is watched, and read by pages", () =>
    Effect.gen(function* () {
      const { address, alice, file } = yield* setup;
      const { blockNumber: fromBlock } = yield* file(alice, 1n);
      const watched = yield* collecting(Ev.watch(LogNote, { address, fromBlock }));
      yield* watched.until(1);
      yield* file(alice, 2n);
      const seen = yield* watched.until(2);
      assert.deepStrictEqual(
        seen.map(({ arg2 }) => BigInt(arg2)),
        [1n, 2n],
      );
      const toBlock = yield* Eth.blockNumber();
      const pages = yield* Stream.runCollect(Ev.pages(LogNote, { address, fromBlock, toBlock }));
      assert.lengthOf(
        pages.flatMap(({ events }) => events),
        2,
      );
    }),
  );
});
