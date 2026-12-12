import { assert } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { Abi, Call, Fn } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Probe } from "../contract/definitions.ts";
import * as CompiledProbe from "../fixtures/contracts/Probe.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { MULTICALL3 } from "./aggregates.ts";
import { deployed, send } from "./onAnvil.ts";

/** The hash of the block before the one a call runs in, as a contract sees it. */
const parentHash = {
  to: MULTICALL3,
  data: Fn.view()("getLastBlockHash", { inputs: [], output: Abi.bytes32 })(),
};

/** How many times each is read while the chain moves. */
const RUNS = 300;

interface Seen {
  readonly number: bigint;
  readonly parent: string;
  readonly value: bigint;
}

anvil("a group, while blocks are mined", (it) => {
  it.effect(
    "reads its block number, the hash before it and a value of that block in one block",
    () =>
      Effect.gen(function* () {
        yield* deployed();
        const probe = yield* deploy(CompiledProbe);
        // a miner: every block it mines changes the value the probe holds, to the number of that block
        const written = new Map<bigint, bigint>();
        const mine = Effect.gen(function* () {
          const next = (yield* Eth.blockNumber()) + 1n;
          const receipt = yield* send({ to: probe, data: Probe.set(next) });
          written.set(receipt.blockNumber, next);
        });
        yield* mine;
        const miner = yield* Effect.forkChild(Effect.forever(mine));

        const reads = { parent: parentHash, value: { to: probe, data: Probe.value() } };
        // the number inside the group: it is of the call that reads the rest
        const group = Call.all({ number: Call.blockNumber, ...reads });
        // the number with a request of its own, then the rest: nothing ties the two
        const untied = Effect.gen(function* () {
          const number = yield* Eth.blockNumber();
          return { number, ...(yield* Call.all(reads)) };
        });
        const counting = Counting.make();
        const [asked, grouped] = yield* Effect.gen(function* () {
          // the first group of a node also asks, once, what it has to know of it
          yield* group;
          const before = counting.requests.length;
          return [
            before,
            yield* Effect.forEach(Array.from({ length: RUNS }), () => group),
          ] as const;
        }).pipe(counting.provide);
        const apart = yield* Effect.forEach(Array.from({ length: RUNS }), () => untied);
        yield* Fiber.interrupt(miner);

        // each against the chain: the block of that number has that parent, and wrote that value
        const disagreeing = (seen: ReadonlyArray<Seen>) =>
          Effect.gen(function* () {
            let count = 0;
            for (const { number, parent, value } of seen) {
              const header = yield* Eth.getBlockByNumber(number, false);
              if (header?.parentHash !== parent || written.get(number) !== value) count++;
            }
            return count;
          });
        assert.strictEqual(yield* disagreeing(grouped), 0, "a group read more than one block");
        // one request each, and the chain did move under them
        assert.deepStrictEqual(
          counting.requests.slice(asked).map(({ method }) => method),
          Array<string>(RUNS).fill("eth_call"),
        );
        assert.isAbove(new Set(grouped.map(({ number }) => number)).size, 20);
        // what the test would see: two requests that nothing ties do come apart
        assert.isAbove(yield* disagreeing(apart), 0);
      }),
    60_000,
  );
});
